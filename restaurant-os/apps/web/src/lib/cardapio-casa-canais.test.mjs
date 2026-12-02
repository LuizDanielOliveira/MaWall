import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import { act, click, flush, input, loadComponent, mount, React, waitFor } from "./test-support/component-harness.mjs";
import {
  CATALOG_PLAN_TTL_MS,
  canPublishCatalog,
  catalogReviewRows,
  countHousePricedChanges,
  isCatalogPlanExpired,
} from "./catalog-publication-ui.js";
import {
  canImportCatalog,
  countHousePriceAdoptions,
  countImportedItems,
  countNameMatches,
  importReviewRows,
  needsKitchenStation,
  needsPublishToClaim,
} from "./catalog-import-ui.js";
import { canClearChannelPrice, channelPriceRows, countUsingHousePrice } from "./channel-price-ui.js";

/**
 * CANAIS (pacote P7; conceito 4.8, 4.11 e o bloco CANAIS da 5.2).
 *
 * A PARIDADE com os modulos puros de Integracoes (`catalog-publication-ui`,
 * `catalog-import-ui`, `channel-price-ui`): o mesmo plano da as mesmas linhas
 * da revisao, as mesmas contagens e a mesma porta do botao (o ritual da casa
 * so poe em frase o que a biblioteca decide). E as regras que a tela defende:
 *   - o plano vale 5 minutos; o 409 do resultado incerto aponta "Sem
 *     confirmacao", o outro 409 e "O cardapio mudou durante a revisao. Veja de
 *     novo.", e a confirmacao de identidade pede confirmar;
 *   - zero e preco decidido; apagar e voltar ao preco da loja
 *     (`clearChannelPrice`), nunca gravar zero;
 *   - o resultado e contado da lista de itens, nunca do numero do payload;
 *   - a chegada na pagina da conexao (`focoDaConexao`/`lerChegada`), as
 *     fileiras harmonicas dos cartoes e o valor da parte "Canais";
 *   - o "Ver se chegou" que a coluna e o lote de Produtos usam (publico.ts),
 *     montado: abre a pagina da conexao de Produtos, do produto aberto e de
 *     Complementos (com a rota de verdade), e o voltar devolve a mesma tela; o
 *     resultado so responde a mudanca feita antes da publicacao;
 * e, montado de verdade (jsdom), os QUATRO ganchos que gravam e a tela:
 *   - o plano do iFood so sai do gesto ("Ver o que muda"): montar nao le;
 *     publicar manda o codigo, o motivo e a assinatura lida; o 409 e o passo
 *     extra viram o conflito certo; o tique de 20 s vence o plano de 5
 *     minutos (publicar e trazer) sem ler o iFood de novo;
 *   - trazer do iFood manda a praca, trava ate a resposta os produtos que o
 *     plano muda, e o 409 derruba o ritual;
 *   - sem confirmacao manda o corpo da biblioteca com a chave do rascunho;
 *   - na troca de login nada sai (publicar, trazer, preco, registrar);
 *   - o preco do canal: vazio apaga (DELETE), zero grava zero (PUT), o mesmo
 *     valor nao grava; o que foi lido chega ao valor da parte "Canais"; o
 *     "Voltar ao preco da loja" recusado aparece no lugar (grade e bloco, com
 *     e sem o campo) com o "Tentar de novo" que apaga de novo;
 *   - o atalho de publicar do bloco abre a pagina da conexao (fecha o
 *     produto); as frases de so leitura sao neutras; Sem confirmacao leva ao
 *     diario; o cartao dos nomes conta pela regra unica da lente; a pagina
 *     da conexao mede o editor de agora; a conexao que nao recebe o cardapio
 *     nao abre;
 *   - toda chamada que grava (publicar, preco, trazer, registrar) sai DENTRO
 *     de `gravacao.acompanhar`: o duble afirma `casa.dentro > 0` e anota a
 *     falta (o gancho engole o erro do duble);
 *   - o preco recusado e FALHA DA CASA, montado com a gravacao de verdade
 *     (`useGravacaoDaCasa`): o selo diz "Nao foi salvo" (nunca "Alteracao
 *     nao salva"), a parte Canais diz "nao salvo", a falha sobrevive ao bloco
 *     (volta ao lugar quando ele monta de novo) e o "Tentar de novo" da
 *     pergunta de saida regrava o ultimo envio; so um envio que passa a solta;
 *   - a recusa de registrar uma alteracao sem confirmacao tambem e falha da
 *     casa ("canal:CONEXAO:comando:ID"), com o tentar que registra de novo, e
 *     sai no sucesso dentro do acompanhar; a resposta que chega depois do
 *     Cancelar ou de sair da tela nada faz (nem falha, nem "Registrada"); o
 *     409 e a confirmacao de identidade nao entram na casa (escolha escrita);
 *   - a praca dos produtos novos se nomeia pelo rotulo e pelo valor; o cartao
 *     dos nomes conta o mesmo que a lista de Produtos mostra (numa marca, os
 *     do cardapio sem categoria); a nota e prosa (`data-simetria="propria"`).
 * So texto, numero e booleano nos asserts (no do DOM so em `assert.ok(a ===
 * b)`). Arquivo so em ASCII (catraca de i18n): a frase acentuada exata e
 * montada por codigo (`pt`).
 */

const requireDoTeste = createRequire(import.meta.url);
const { QueryClient, QueryClientProvider } = requireDoTeste("@tanstack/react-query");

const catalogo = loadComponent("i18n/locales/parts/pt-BR.cardapio.ts").default;
const catalogoEn = loadComponent("i18n/locales/parts/en-US.cardapio.ts").default;

function ler(raiz, caminho) {
  return caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);
}

/** O t do app sobre o catalogo real: plural por `count` (o pt-BR poe 0 e 1 no _one) e {{valores}}. */
function traduzir(raiz, chave, opcoes = {}) {
  let texto;
  if (typeof opcoes.count === "number") texto = ler(raiz, `${chave}_${opcoes.count === 1 || opcoes.count === 0 ? "one" : "other"}`);
  if (typeof texto !== "string") texto = ler(raiz, chave);
  if (typeof texto !== "string") return chave;
  return texto.replace(/\{\{(\w+)\}\}/g, (_tudo, nome) => String(opcoes[nome] ?? ""));
}
const t = (chave, opcoes) => traduzir(catalogo, chave, opcoes);
const i18nFalso = { useTranslation: () => ({ t, i18n: { language: "pt-BR" } }), initReactI18next: { type: "3rdParty", init: () => undefined } };

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = {
  "a~": 0xe3,
  "o~": 0xf5,
  "a'": 0xe1,
  "e'": 0xe9,
  "e^": 0xea,
  "o'": 0xf3,
  "u'": 0xfa,
  "i'": 0xed,
  "c,": 0xe7,
  "a`": 0xe0,
  "U'": 0xda,
  ".": 0xb7,
  ">": 0x203a,
  "...": 0x2026,
  "->": 0x2192,
  NE: 0x2197,
};
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });
const ESPACO_DURO = new RegExp("[" + String.fromCharCode(0xa0) + String.fromCharCode(0x202f) + "]", "g");
const semEspacoDuro = (texto) => texto.replace(ESPACO_DURO, " ");

const formatadores = loadComponent("ui/formatters.ts", { "react-i18next": i18nFalso });
formatadores.configureFormatting({ locale: "pt-BR", currency: "BRL", timeZone: "America/Sao_Paulo" });

const apiErro = loadComponent("lib/api-error.ts");
const { ApiError } = apiErro;
/* lib/api fica de fora (o modulo inteiro do painel): so o ApiError de verdade, o mesmo do operator-error. */
const LIMITES = { "../../../../../lib/api": { ApiError }, "./api-error.ts": apiErro, "../../../../../ui/formatters": formatadores };

const PASTA = "features/cardapio/casa/areas/canais/";
const publicacao = loadComponent(`${PASTA}publicacao.ts`, LIMITES);
const trazer = loadComponent(`${PASTA}trazer.ts`, LIMITES);
const precos = loadComponent(`${PASTA}precos.ts`, LIMITES);
const semConfirmacao = loadComponent(`${PASTA}sem-confirmacao.ts`, LIMITES);
const conexoes = loadComponent(`${PASTA}conexoes.ts`, LIMITES);
const valor = loadComponent(`${PASTA}valor-canais.ts`, LIMITES);
/* O "Ver se chegou" chama o ir da casa: o contexto falso guarda cada pedido (destino e opcoes). */
const pedidosDoVer = [];
const publico = loadComponent(`${PASTA}publico.ts`, {
  "react-i18next": i18nFalso,
  "../../casa-contexto": { useCasa: () => ({ ir: (destino, opcoes) => pedidosDoVer.push({ destino, opcoes }) }) },
});
const rota = loadComponent("features/cardapio/casa/casa-rota.ts");

/* ------------------------------ dados de prova ------------------------------ */

const HEX = "ab".repeat(32);

function itemDoPlano(id, extra = {}) {
  return {
    action: "UPDATE",
    localProductId: id,
    externalCode: id,
    partnerItemId: `if-${id}`,
    name: `Produto ${id}`,
    description: null,
    priceCents: 1000,
    priceSource: "HOUSE",
    status: "AVAILABLE",
    localCategoryId: "c1",
    categoryName: "Pizzas",
    priceDeltaCents: 0,
    optionGroups: [],
    imageUrl: null,
    ...extra,
  };
}

/* O plano da Caserita na bancada: a pizza com preco proprio sobe 9 reais, a pequena sobe, o calzone
   muda o nome, um nasce, uma Coca cai, a outra sobe, o Kuat fica igual e um item sobe pausado. */
const ITENS = [
  itemDoPlano("p0", { name: "Pizza Tradicional Grande", priceCents: 6990, priceSource: "CHANNEL", priceDeltaCents: 900 }),
  itemDoPlano("p1", { name: "Pizza Tradicional Pequena", priceCents: 3200, priceDeltaCents: 210 }),
  itemDoPlano("p4", { name: "Calzone Tradicional", priceCents: 4800, priceDeltaCents: 0 }),
  itemDoPlano("p5", { action: "CREATE", name: "Calzone Doce", priceCents: 5300, priceDeltaCents: null, partnerItemId: null }),
  itemDoPlano("p6", { name: "Coca-Cola Zero 2 litros", priceCents: 1800, priceDeltaCents: -190 }),
  itemDoPlano("p7", { name: "Coca-Cola 2 litros", priceCents: 1800, priceDeltaCents: 110 }),
  itemDoPlano("p8", { action: "UNCHANGED", name: "Kuat 2 litros", priceCents: 1500, priceDeltaCents: 0 }),
  itemDoPlano("p9", { action: "CREATE", name: "Suco de Uva", priceCents: 900, priceDeltaCents: null, partnerItemId: null, status: "UNAVAILABLE" }),
];

function previaDaPublicacao(itens = ITENS, extra = {}, detalheExtra = {}) {
  const mudam = itens.filter((item) => item.action === "UPDATE");
  return {
    connection: { publicId: "ifood-caserita", provider: "ifood", displayName: "iFood Caserita", status: "ACTIVE", adapterVersion: 3 },
    catalogId: "cat",
    plan: {
      categories: [],
      items: itens,
      orphans: [{ partnerItemId: "if-x", name: "Guarana", externalCode: null, priceCents: 1600 }],
      preview: {
        categoriesToCreate: 0,
        itemsToCreate: itens.filter((item) => item.action === "CREATE").length,
        itemsToUpdate: mudam.length,
        itemsUnchanged: itens.filter((item) => item.action === "UNCHANGED").length,
        itemsPublishedPaused: itens.filter((item) => item.action !== "UNCHANGED" && item.status === "UNAVAILABLE").length,
        priceIncreases: mudam.filter((item) => item.priceDeltaCents > 0).length,
        priceDecreases: mudam.filter((item) => item.priceDeltaCents < 0).length,
        largestPriceSwingCents: mudam.reduce((maior, item) => Math.max(maior, Math.abs(item.priceDeltaCents ?? 0)), 0),
        orphans: 1,
      },
      blockers: [],
      warnings: [{ code: "PARTNER_CATEGORY_PAUSED", name: "Bebidas" }],
      ...detalheExtra,
    },
    categoriesToCreate: [],
    planFingerprint: HEX,
    readAt: "2026-11-30T12:00:00.000Z",
    connectionBlockers: [],
    itemsOverCap: 0,
    publishable: true,
    ...extra,
  };
}

const dinheiro = (centavos) => semEspacoDuro(formatadores.formatCurrency(centavos));

/* ------------------------------ publicar ---------------------------------- */

test("paridade da revisao: o mesmo plano da as mesmas linhas, na mesma ordem, que Integracoes", () => {
  const previa = previaDaPublicacao();
  assert.deepEqual(publicacao.linhasDaRevisao(previa), catalogReviewRows(previa.plan.items));
  assert.deepEqual(publicacao.linhasDaRevisao(null), []);
  /* A maior variacao vem primeiro (o que pode custar dinheiro). */
  assert.equal(publicacao.linhasDaRevisao(previa)[0].item.localProductId, "p0");
});

test("os numeros do plano sao os do servidor, so os que nao sao zero, na ordem da conceito", () => {
  const previa = previaDaPublicacao();
  const contagens = publicacao.contagensDoPlano(previa.plan.preview);
  assert.deepEqual(
    contagens.map((item) => [item.id, item.n]),
    [
      ["criar", 2],
      ["atualizar", 5],
      ["sobem", 3],
      ["caem", 1],
      ["pausados", 1],
    ],
  );
  assert.equal(publicacao.contagensDoPlano({ ...previa.plan.preview, priceDecreases: 0, itemsPublishedPaused: 0 }).length, 3);
  const frase = contagens.map((item) => `${item.n} ${t(item.rotulo, { count: item.n })}`).join(" - ");
  assert.equal(frase, pt("2 a criar - 5 a atualizar - 3 pre[c,]os sobem - 1 cai - 1 sobe pausado"));
});

test("os riscos sao os que o plano prova: a maior variacao e o que vai com o preco da loja (a conta de Integracoes)", () => {
  const previa = previaDaPublicacao();
  const riscos = publicacao.riscosDoPlano(previa, dinheiro);
  assert.deepEqual(
    riscos.map((risco) => risco.id),
    ["variacao", "casa"],
  );
  assert.equal(riscos[1].texto.params.count, countHousePricedChanges(previa.plan.items));
  assert.equal(
    semEspacoDuro(t(riscos[0].texto.key, riscos[0].texto.params)),
    pt("Maior varia[c,][a~]o: Pizza Tradicional Grande sobe de R$ 60,90 para R$ 69,90."),
  );
  assert.equal(
    t(riscos[1].texto.key, riscos[1].texto.params),
    pt("6 produtos v[a~]o com o pre[c,]o da loja: o iFood cobra a comiss[a~]o em cima dele."),
  );
  /* Sem variacao e sem preco da loja, nenhum reconhecimento (ritual vazio ensina a marcar sem ler). */
  const calmo = previaDaPublicacao([itemDoPlano("p0", { priceSource: "CHANNEL", priceDeltaCents: 0 })]);
  assert.deepEqual(publicacao.riscosDoPlano(calmo, dinheiro), []);
});

test("paridade do botao: o ritual da casa abre exatamente quando canPublishCatalog abre, e diz o que falta", () => {
  const previa = previaDaPublicacao();
  const motivos = ["", "curto", "Precos da semana revisados.", "x".repeat(501)];
  const codigos = ["", "ifood-dom-vitorio", " ifood-caserita "];
  let casos = 0;
  for (const motivo of motivos)
    for (const confirmacao of codigos)
      for (const variacao of [false, true])
        for (const casa of [false, true])
          for (const [pendente, inutil, travada, permitido] of [
            [false, false, false, true],
            [true, false, false, true],
            [false, true, false, true],
            [false, false, true, true],
            [false, false, false, false],
          ]) {
            const ritual = publicacao.ritualDaPublicacao({ previa, publicId: "ifood-caserita", confirmacao, motivo, cientes: { variacao, casa }, pendente, inutil, travada, permitido });
            const biblioteca = canPublishCatalog({
              plan: previa,
              publicId: "ifood-caserita",
              confirm: confirmacao.trim(),
              reason: motivo,
              houseAcknowledged: casa,
              swingAcknowledged: variacao,
              pending: pendente,
              expired: inutil,
              locked: travada,
              allowed: permitido,
            });
            assert.equal(ritual.podePublicar, biblioteca, JSON.stringify({ motivo, confirmacao, variacao, casa, pendente, inutil, travada, permitido }));
            if (ritual.oferecido && permitido && !pendente) assert.equal(ritual.podePublicar, ritual.faltas.length === 0);
            casos += 1;
          }
  assert.equal(casos, 4 * 3 * 2 * 2 * 5);
  const comTudo = publicacao.ritualDaPublicacao({
    previa,
    publicId: "ifood-caserita",
    confirmacao: "",
    motivo: "",
    cientes: { variacao: false, casa: false },
    pendente: false,
    inutil: false,
    travada: false,
    permitido: true,
  });
  assert.deepEqual(comTudo.faltas, ["riscos", "motivo", "codigo"]);
  const lista = new Intl.ListFormat("pt-BR", { style: "long", type: "conjunction" }).format(comTudo.faltas.map((falta) => t(`cardapio.casa.canais.publicar.falta.${falta}`)));
  assert.equal(t("cardapio.casa.canais.publicar.falta.frase", { lista }), pt("Para publicar falta conferir os riscos, escrever o motivo e colar o c[o']digo."));
});

test("plano com bloqueador, impedimento de conexao ou nada a mudar nao oferece o ritual", () => {
  const base = { publicId: "ifood-caserita", confirmacao: "ifood-caserita", motivo: "Precos da semana revisados.", cientes: { variacao: true, casa: true }, pendente: false, inutil: false, travada: false, permitido: true };
  const bloqueado = previaDaPublicacao(ITENS, { publishable: false }, { blockers: [{ code: "ZERO_PRICE", name: "Agua sem Gas", priceCents: 0 }] });
  assert.equal(publicacao.ritualDaPublicacao({ ...base, previa: bloqueado }).oferecido, false);
  const impedido = previaDaPublicacao(ITENS, { connectionBlockers: ["A conexao nao esta ativa."], publishable: false });
  const ritual = publicacao.ritualDaPublicacao({ ...base, previa: impedido });
  assert.equal(ritual.oferecido, false);
  assert.deepEqual(ritual.conexaoImpede, ["A conexao nao esta ativa."]);
  const igual = previaDaPublicacao([itemDoPlano("p8", { action: "UNCHANGED" })], { publishable: false });
  assert.equal(publicacao.ritualDaPublicacao({ ...base, previa: igual }).oferecido, false);
  /* O ritual oferecido mas travado (conexao que nao publica) nao abre o botao. */
  assert.equal(publicacao.ritualDaPublicacao({ ...base, previa: previaDaPublicacao(), travada: true }).podePublicar, false);
});

test("o bloqueador leva ao campo que conserta: o produto pelo nome, o grupo em Complementos", () => {
  const bloqueios = publicacao.bloqueiosDoPlano(
    [
      { code: "NAME_TOO_LONG", name: "Combo X-Egg", length: 112, limit: 100 },
      { code: "ZERO_PRICE", name: "Agua sem Gas", priceCents: 0 },
      { code: "MISSING_CATEGORY", name: "Burger da Casa" },
      { code: "REQUIRED_GROUP_WITHOUT_OPTIONS", name: "Pizza Grande", groupName: "Bordas" },
      { code: "NAME_TOO_LONG", name: "Combo X-Egg", length: 112, limit: 100 },
      { code: "ZERO_PRICE", name: "Produto que nao existe", priceCents: 0 },
    ],
    [
      { id: "p35", name: "Combo X-Egg" },
      { id: "p70", name: "Agua sem Gas" },
      { id: "p71", name: "Burger da Casa" },
    ],
    [{ id: "g-bordas", name: "Bordas" }],
  );
  assert.equal(bloqueios.length, 5, "o repetido sai");
  assert.deepEqual(bloqueios[0].alvo, { tipo: "produto", produto: "p35", foco: "produto.nome:p35" });
  assert.deepEqual(bloqueios[1].alvo, { tipo: "produto", produto: "p70", foco: "produto.preco:p70" });
  assert.deepEqual(bloqueios[2].alvo, { tipo: "produto", produto: "p71", foco: "produto.categoria:p71" });
  assert.deepEqual(bloqueios[3].alvo, { tipo: "grupo", grupo: "g-bordas" });
  assert.equal(bloqueios[4].alvo, null);
  const frases = bloqueios.slice(0, 4).map((bloqueio) => t(bloqueio.texto.key, bloqueio.texto.params));
  assert.deepEqual(frases, [
    pt("Combo X-Egg: nome com 112 letras (m[a']x. 100)"),
    pt("Agua sem Gas: pre[c,]o zero"),
    "Burger da Casa: sem categoria",
    pt("Bordas [e'] obrigat[o']rio e n[a~]o tem op[c,][a~]o [a`] venda"),
  ]);
});

test("o plano vale 5 minutos (a mesma validade de Integracoes)", () => {
  assert.equal(publicacao.CATALOG_PLAN_TTL_MS, 5 * 60_000);
  assert.equal(CATALOG_PLAN_TTL_MS, publicacao.CATALOG_PLAN_TTL_MS);
  const lido = Date.parse("2026-11-30T12:00:00.000Z");
  assert.equal(isCatalogPlanExpired(lido, lido + 5 * 60_000), false);
  assert.equal(isCatalogPlanExpired(lido, lido + 5 * 60_000 + 1), true);
  assert.equal(t("cardapio.casa.canais.publicar.vale", { minutos: 5 }), "O plano vale 5 minutos. Veja de novo antes de publicar.");
});

test("o conflito da resposta: 409 incerto, 409 do cardapio que mudou e a confirmacao de identidade", () => {
  const { conflitoDaPublicacao } = publicacao;
  assert.equal(conflitoDaPublicacao(new ApiError("x", 409, { code: "CATALOG_COMMAND_OUTCOME_UNKNOWN" })), "semConfirmacao");
  assert.equal(conflitoDaPublicacao(new ApiError("x", 409, { code: "CATALOG_PLAN_CHANGED" })), "mudou");
  assert.equal(conflitoDaPublicacao(new ApiError("x", 409, null)), "mudou");
  assert.equal(conflitoDaPublicacao(new ApiError("x", 403, { code: "MFA_STEP_UP_REQUIRED" })), "confirmar");
  assert.equal(conflitoDaPublicacao(new ApiError("x", 403, { code: "MFA_STEP_UP_CANCELLED" })), "confirmar");
  assert.equal(conflitoDaPublicacao(new ApiError("x", 400, { code: "BAD" })), null);
  assert.equal(conflitoDaPublicacao(new Error("x")), null);
  assert.equal(t("cardapio.casa.canais.publicar.conflito.mudou"), pt("O card[a']pio mudou durante a revis[a~]o. Veja de novo."));
  assert.equal(t("cardapio.casa.canais.publicar.conflito.semConfirmacao"), pt("Uma altera[c,][a~]o anterior ainda est[a'] sem confirma[c,][a~]o."));
  assert.equal(t("cardapio.casa.estado.confirmeQueEVoce"), pt("Para publicar, confirme que [e'] voc[e^]."));
});

test("o resultado item por item: a palavra do desfecho e o resumo contado da lista, nunca do payload", () => {
  const item = (id, outcome, extra = {}) => ({
    localProductId: id,
    externalCode: id,
    name: `Produto ${id}`,
    categoryName: "Pizzas",
    action: "UPDATE",
    outcome,
    skipReason: null,
    priceCents: 1000,
    priceSource: "HOUSE",
    priceDeltaCents: 0,
    status: "AVAILABLE",
    providerRef: null,
    error: null,
    outcomeKey: null,
    detail: null,
    mappingWritten: false,
    mappingError: null,
    photoWarning: null,
    ...extra,
  });
  const traduzirTexto = (texto) => t(texto.key, texto.params);
  const palavra = (entrada) => traduzirTexto(publicacao.linhaDoResultado(entrada, traduzirTexto).palavra);
  assert.equal(palavra(item("a", "PUBLISHED")), "Publicado");
  assert.equal(palavra(item("a", "UNCHANGED")), pt("Sem mudan[c,]a"));
  assert.equal(palavra(item("a", "QUEUED")), "Na fila");
  assert.equal(palavra(item("a", "PARTIAL")), "Em parte");
  assert.equal(palavra(item("a", "RETRYABLE")), "Tentar de novo");
  assert.equal(palavra(item("a", "UNKNOWN")), pt("Sem confirma[c,][a~]o: n[a~]o repita"));
  assert.equal(palavra(item("a", "SKIPPED", { skipReason: "CAP" })), pt("Pulado: passou do limite desta publica[c,][a~]o"));
  assert.equal(palavra(item("a", "REJECTED", { outcomeKey: "PARTNER_VALIDATION", detail: "name: size" })), pt("Recusado: o iFood n[a~]o aceitou um campo"));
  assert.equal(palavra(item("a", "REJECTED", { error: "HTTP 400" })), "Recusado: HTTP 400");
  const foto = publicacao.linhaDoResultado(item("a", "PUBLISHED", { photoWarning: "imagem grande" }), traduzirTexto);
  assert.equal(foto.foto, "imagem grande");
  const resultado = {
    items: [item("a", "PUBLISHED"), item("b", "PUBLISHED"), item("c", "UNCHANGED"), item("d", "REJECTED"), item("e", "UNKNOWN")],
    summary: { published: 99, unchanged: 0, rejected: 0, unknown: 0 },
  };
  const resumo = publicacao.resumoDoResultado(resultado);
  assert.equal(resumo.textos.map(traduzirTexto).join(" - "), pt("2 publicados - 1 sem mudan[c,]a - 1 recusado - 1 sem confirma[c,][a~]o"));
  assert.equal(resumo.temFalha, true);
  assert.equal(publicacao.resumoDoResultado({ items: [item("a", "PUBLISHED"), item("b", "UNCHANGED")] }).temFalha, false);
});

/* ------------------------------ trazer ------------------------------------ */

function itemDeTrazer(id, extra = {}) {
  return {
    action: "CREATE",
    partnerItemId: id,
    partnerExternalCode: null,
    name: `Item ${id}`,
    description: null,
    imageUrl: null,
    matchedBy: null,
    localProductId: null,
    partnerPriceCents: 2990,
    housePriceCents: null,
    channelPriceCents: null,
    partnerCategoryId: "cat-1",
    categoryName: "Pizzas Doces",
    isAvailable: true,
    linkMapping: true,
    fills: [],
    groups: [],
    notes: [],
    ...extra,
  };
}

const ITENS_DE_TRAZER = [
  itemDeTrazer("if-1", { name: "Pizza Brotinho de Chocolate", notes: [{ code: "HOUSE_PRICE_FROM_PARTNER", partnerCents: 2990 }, { code: "SELLS_WITHOUT_STOCK" }] }),
  itemDeTrazer("if-2", { name: "Guarana 2 litros", notes: [{ code: "HOUSE_PRICE_FROM_PARTNER", partnerCents: 1600 }] }),
  itemDeTrazer("if-3", { action: "COMPLETE", name: "Calzone Doce", matchedBy: "NAME", localProductId: "p5", fills: ["CHANNEL_PRICE"], notes: [{ code: "HOUSE_PRICE_DIFFERS", localCents: 5300, partnerCents: 5590 }] }),
  itemDeTrazer("if-4", { action: "LINK", name: "Kuat 2 litros", matchedBy: "MAPPING", localProductId: "p8" }),
  itemDeTrazer("if-5", { action: "UNCHANGED", name: "Coca-Cola 2 litros", matchedBy: "EXTERNAL_CODE", localProductId: "p7", linkMapping: false }),
];

function previaDeTrazer(itens = ITENS_DE_TRAZER, extra = {}) {
  return {
    connection: { publicId: "ifood-caserita", provider: "ifood", displayName: "iFood Caserita", status: "ACTIVE", adapterVersion: 3 },
    catalogId: "cat",
    plan: {
      categories: [],
      items: itens,
      localOnly: [{ localProductId: "p2", name: "Pizza Doce Grande", priceCents: 5200, isActive: true }],
      preview: {
        itemsToCreate: itens.filter((item) => item.action === "CREATE").length,
        itemsToComplete: itens.filter((item) => item.action === "COMPLETE").length,
        itemsToLink: itens.filter((item) => item.action === "LINK").length,
        itemsUnchanged: itens.filter((item) => item.action === "UNCHANGED").length,
        categoriesToCreate: 0,
        groupsToCreate: 0,
        optionsToCreate: 0,
        housePricesFromPartner: 2,
        channelPriceDivergences: 0,
        itemsPaused: 0,
        productsWithoutRecipe: 2,
        localOnly: 1,
      },
      blockers: [{ code: "PARTNER_ITEM_WITHOUT_NAME", partnerItemId: "if-9", name: "" }],
    },
    planFingerprint: HEX,
    readAt: "2026-11-30T12:00:00.000Z",
    connectionBlockers: [],
    itemsOverCap: 0,
    importable: true,
    ...extra,
  };
}

test("paridade de trazer: as mesmas linhas, os mesmos riscos e a mesma porta (com a praca) que Integracoes", () => {
  const previa = previaDeTrazer();
  assert.deepEqual(trazer.linhasDaImportacao(previa), importReviewRows(previa.plan.items));
  const riscos = trazer.riscosDaImportacao(previa);
  assert.deepEqual(
    riscos.map((risco) => [risco.id, risco.texto.params.count]),
    [
      ["casa", countHousePriceAdoptions(previa.plan.items)],
      ["nome", countNameMatches(previa.plan.items)],
    ],
  );
  assert.deepEqual(
    trazer.contagensDaImportacao(previa.plan.preview).map((item) => [item.id, item.n]),
    [
      ["criar", 2],
      ["completar", 1],
      ["vincular", 1],
    ],
  );
  let casos = 0;
  for (const praca of ["", "coz"])
    for (const pracasLigadas of [0, 2])
      for (const cientes of [
        { casa: false, nome: false },
        { casa: true, nome: false },
        { casa: true, nome: true },
      ])
        for (const motivo of ["", "Trazendo o cardapio do iFood."])
          for (const confirmacao of ["", "ifood-caserita"]) {
            const ritual = trazer.ritualDaImportacao({ previa, publicId: "ifood-caserita", confirmacao, motivo, cientes, praca, pracasLigadas, pendente: false, inutil: false, travada: false, permitido: true });
            const biblioteca = canImportCatalog({
              plan: previa,
              publicId: "ifood-caserita",
              confirm: confirmacao.trim(),
              reason: motivo,
              houseAcknowledged: cientes.casa,
              matchAcknowledged: cientes.nome,
              kitchenStationId: praca,
              stationOptions: pracasLigadas,
              pending: false,
              expired: false,
              locked: false,
              allowed: true,
            });
            assert.equal(ritual.podeTrazer, biblioteca);
            assert.equal(ritual.pedePraca, needsKitchenStation({ items: previa.plan.items, stationOptions: pracasLigadas }));
            assert.equal(ritual.podeTrazer, ritual.faltas.length === 0);
            casos += 1;
          }
  assert.equal(casos, 2 * 2 * 3 * 2 * 2);
  const semNada = trazer.ritualDaImportacao({
    previa,
    publicId: "ifood-caserita",
    confirmacao: "",
    motivo: "",
    cientes: { casa: false, nome: false },
    praca: "",
    pracasLigadas: 2,
    pendente: false,
    inutil: false,
    travada: false,
    permitido: true,
  });
  assert.deepEqual(semNada.faltas, ["riscos", "praca", "motivo", "codigo"]);
  assert.equal(t(trazer.bloqueiosDaImportacao(previa.plan.blockers)[0].texto.key), "Um item sem nome no iFood");
  assert.equal(t("cardapio.casa.canais.trazer.nota"), pt("Nada [e'] apagado. Produto que j[a'] existe mant[e']m nome e pre[c,]o; s[o'] o vazio [e'] completado."));
});

test("o resultado de trazer: o que nasceu, completou e vinculou, e o que espera publicar", () => {
  const resultado = {
    items: [],
    summary: { created: 2, completed: 1, linked: 0, unchanged: 3, skipped: 1 },
    claimPending: 3,
  };
  const resumo = trazer.resumoDaImportacao(resultado);
  assert.equal(resumo.tocados, countImportedItems(resultado.summary));
  assert.equal(resumo.reivindicar, needsPublishToClaim(resultado) ? 3 : 0);
  assert.equal(resumo.textos.map((texto) => t(texto.key, texto.params)).join(" - "), "2 criados - 1 completado");
  assert.equal(
    t("cardapio.casa.canais.trazer.resultado.publicar", { count: 3 }),
    pt("3 itens vinculados esperam voc[e^] publicar para levar o c[o']digo daqui ao iFood."),
  );
  assert.equal(trazer.resumoDaImportacao({ ...resultado, claimPending: 0 }).reivindicar, 0);
  assert.equal(trazer.conflitoDaImportacao(new ApiError("x", 409, { code: "CATALOG_IMPORT_PLAN_CHANGED" })), "mudou");
  assert.equal(trazer.conflitoDaImportacao(new ApiError("x", 403, { code: "MFA_STEP_UP_REQUIRED" })), "confirmar");
});

/* ------------------------------ preco so no iFood -------------------------- */

function linhaDePreco(id, extra = {}) {
  return {
    productId: id,
    name: `Produto ${id}`,
    categoryId: "c1",
    categoryName: "Pizzas",
    isActive: true,
    isAvailable: true,
    housePriceCents: 6090,
    channelPriceCents: null,
    publishedPriceCents: 6090,
    priceSource: "HOUSE_PRICE",
    decidedBy: null,
    decidedAt: null,
    ...extra,
  };
}

const LISTA_DE_PRECOS = {
  connection: { publicId: "ifood-caserita", provider: "ifood", displayName: "iFood Caserita", status: "ACTIVE" },
  products: [
    linhaDePreco("p0", { name: "Pizza Tradicional Grande", channelPriceCents: 6990, publishedPriceCents: 6990, priceSource: "CHANNEL_PRICE", decidedAt: "2026-11-28T21:02:00.000Z" }),
    linhaDePreco("p1", { name: "Pizza Tradicional Pequena", housePriceCents: 3200, publishedPriceCents: 3200 }),
    linhaDePreco("p6", { name: "Coca-Cola Zero 2 litros", categoryName: "Bebidas", housePriceCents: 1800, publishedPriceCents: 1800 }),
    linhaDePreco("p9", { name: "Brinde", categoryName: null, categoryId: null, channelPriceCents: 0, publishedPriceCents: 0, priceSource: "CHANNEL_PRICE" }),
  ],
  summary: { products: 4, withChannelPrice: 2, usingHousePrice: 2 },
};

test("paridade da grade: os filtros, a ordem e as contagens de Integracoes", () => {
  for (const filtro of ["all", "house", "channel"]) {
    assert.deepEqual(precos.linhasDoPreco(LISTA_DE_PRECOS, filtro), channelPriceRows(LISTA_DE_PRECOS.products, { filter: filtro }), filtro);
  }
  assert.deepEqual(precos.contagensDoPreco(LISTA_DE_PRECOS), { todos: 4, casa: countUsingHousePrice(LISTA_DE_PRECOS.products), proprio: 2 });
  /* Sem categoria vai para o fim. */
  assert.equal(precos.linhasDoPreco(LISTA_DE_PRECOS, "all").at(-1).productId, "p9");
  assert.deepEqual(precos.contagensDoPreco(null), { todos: 0, casa: 0, proprio: 0 });
});

test("zero e preco decidido; apagar e voltar ao preco da loja, nunca gravar zero", () => {
  const [decidido, semDecisao] = LISTA_DE_PRECOS.products;
  assert.deepEqual(precos.gestoDoPreco(decidido, null), { tipo: "voltar" });
  assert.equal(canClearChannelPrice(decidido), true);
  assert.deepEqual(precos.gestoDoPreco(semDecisao, null), { tipo: "nada" });
  assert.deepEqual(precos.gestoDoPreco(semDecisao, 0), { tipo: "decidir", centavos: 0 });
  assert.deepEqual(precos.gestoDoPreco(decidido, 0), { tipo: "decidir", centavos: 0 });
  assert.deepEqual(precos.gestoDoPreco(decidido, 6990), { tipo: "nada" });
  assert.deepEqual(precos.gestoDoPreco(semDecisao, 6090), { tipo: "decidir", centavos: 6090 });
  assert.equal(precos.aceitaDecisao("DISCONNECTED"), false);
  assert.equal(precos.aceitaDecisao("ACTIVE"), true);
  assert.equal(precos.aceitaDecisao(null), true);
  assert.equal(t("cardapio.casa.canais.preco.regra"), pt("Voltar ao pre[c,]o da loja tira a decis[a~]o. R$ 0,00 [e'] um pre[c,]o decidido (brinde)."));
  assert.equal(t("cardapio.casa.canais.preco.zero"), pt("R$ 0,00 no iFood: o iFood recusa pre[c,]o zero ao publicar."));
  assert.equal(t("cardapio.casa.canais.preco.marcador", { preco: "R$ 60,90" }), pt("Igual [a`] loja (R$ 60,90)"));
});

test("a recusa do preco em frase da casa: os codigos da biblioteca, a permissao e a rede", () => {
  const frase = (erro) => {
    const saida = precos.erroDoPreco(erro);
    return [saida.texto ? t(saida.texto.key) : null, saida.corrida];
  };
  assert.deepEqual(frase(new ApiError("x", 404, { code: "CHANNEL_PRICE_NOT_SET" })), [pt("Este produto j[a'] estava com o pre[c,]o da loja."), true]);
  assert.deepEqual(frase(new ApiError("x", 409, { code: "CHANNEL_PRICE_ALREADY_CLEARED" })), [pt("Algu[e']m j[a'] voltou este pre[c,]o ao da loja. Veja o de agora."), true]);
  assert.deepEqual(frase(new ApiError("x", 409, { code: "INTEGRATION_CONNECTION_TERMINAL" })), [
    pt("A conex[a~]o foi desconectada: o pre[c,]o do iFood n[a~]o muda mais por aqui."),
    false,
  ]);
  assert.deepEqual(frase(new ApiError("x", 403, { code: "FORBIDDEN" })), [t("cardapio.casa.estado.semPermissao"), false]);
  assert.deepEqual(frase(new ApiError("x", 0, null)), [pt("N[a~]o foi salvo: confira a internet."), false]);
  assert.deepEqual(frase(new ApiError("x", 409, { code: "OTHER" })), [null, true]);
  assert.deepEqual(frase(new ApiError("x", 400, { code: "OTHER" })), [null, false]);
});

/* ------------------------------ sem confirmacao ---------------------------- */

test("sem confirmacao: as travas do registro (evidencia 20 a 2000, motivo 12 a 500, codigo, finalidade) e o corpo", () => {
  const comando = {
    id: "cmd-sab-0001",
    type: "UPDATE_CATALOG_ITEM_PRICE",
    externalId: "p35",
    merchantRef: "merchant-sabor",
    executionRevision: 3,
    updatedAt: "2026-11-29T10:00:00.000Z",
    createdAt: "2026-11-29T10:00:00.000Z",
    lastError: "timeout",
    providerRef: null,
  };
  const { faltasDaResolucao, corpoDaResolucao, RASCUNHO_VAZIO, EVIDENCIA_MIN, EVIDENCIA_MAX, MOTIVO_MIN, MOTIVO_MAX } = semConfirmacao;
  assert.deepEqual([EVIDENCIA_MIN, EVIDENCIA_MAX, MOTIVO_MIN, MOTIVO_MAX], [20, 2000, 12, 500]);
  assert.deepEqual(faltasDaResolucao(comando, RASCUNHO_VAZIO), ["conclusao", "evidencia", "motivo", "codigo", "finalidade"]);
  const pronto = {
    conclusao: "APPLIED",
    evidencia: "Protocolo 4471 do suporte iFood, 29/11 10:20.",
    motivo: "O preco aparece certo no app.",
    codigo: " cmd-sab-0001 ",
    finalidade: true,
  };
  assert.deepEqual(faltasDaResolucao(comando, pronto), []);
  assert.deepEqual(faltasDaResolucao(comando, { ...pronto, evidencia: "x".repeat(19) }), ["evidencia"]);
  assert.deepEqual(faltasDaResolucao(comando, { ...pronto, evidencia: "x".repeat(2001) }), ["evidencia"]);
  assert.deepEqual(faltasDaResolucao(comando, { ...pronto, motivo: "curto" }), ["motivo"]);
  assert.deepEqual(faltasDaResolucao(comando, { ...pronto, codigo: "cmd-outro" }), ["codigo"]);
  assert.deepEqual(corpoDaResolucao(comando, 7, pronto), {
    confirm: "cmd-sab-0001",
    expectedUpdatedAt: comando.updatedAt,
    expectedExecutionRevision: 7,
    expectedCommandRevision: 3,
    merchantRef: "merchant-sabor",
    outcome: "APPLIED",
    reason: "O preco aparece certo no app.",
    evidence: "Protocolo 4471 do suporte iFood, 29/11 10:20.",
    finalityConfirmed: true,
  });
  assert.equal(corpoDaResolucao(comando, 7, { ...pronto, finalidade: false }), null);
  assert.equal(t(semConfirmacao.tipoDoComando("UPDATE_CATALOG_ITEM_PRICE")), pt("Pre[c,]o do produto"));
  assert.equal(t(semConfirmacao.tipoDoComando("ALGO_NOVO")), pt("Altera[c,][a~]o do card[a']pio"));
  assert.equal(
    semConfirmacao.alvoDoComando({ type: "PAUSE_CATALOG_OPTION", externalId: "m1" }, [], [{ modifiers: [{ id: "m1", name: "Borda de Catupiry" }] }]),
    "Borda de Catupiry",
  );
  assert.equal(semConfirmacao.alvoDoComando(comando, [{ id: "p35", name: "Combo X-Egg" }], []), "Combo X-Egg");
  assert.equal(semConfirmacao.alvoDoComando(comando, [], []), "p35");
});

/* ------------------------------ conexoes, chegada, cartoes ------------------ */

test("a chegada na pagina da conexao: o foco que a casa leva e o pedido que a pagina le", () => {
  const { focoDaConexao, lerChegada } = conexoes;
  assert.equal(focoDaConexao("resultado", "ifood-caserita"), "canais.resultado:ifood-caserita");
  /* O que a coluna e o lote de Produtos pedem pelo publico.ts e o mesmo foco que a pagina le. */
  assert.equal(publico.focoDoResultado("ifood-caserita"), focoDaConexao("resultado", "ifood-caserita"));
  assert.equal(lerChegada(publico.focoDoResultado("ifood-dom-vitorio"), "ifood-dom-vitorio").resultado, true);
  assert.equal(focoDaConexao("preco", "ifood-caserita", "house"), "canais.preco:ifood-caserita:house");
  assert.deepEqual(lerChegada("canais.resultado:ifood-caserita", "ifood-caserita"), { parte: "publicar", ler: false, resultado: true, filtro: "all" });
  assert.deepEqual(lerChegada("canais.ler:ifood-caserita", "ifood-caserita"), { parte: "publicar", ler: true, resultado: false, filtro: "all" });
  assert.deepEqual(lerChegada("canais.preco:ifood-caserita:channel", "ifood-caserita"), { parte: "preco", ler: false, resultado: false, filtro: "channel" });
  assert.deepEqual(lerChegada("canais.semConfirmacao:ifood-caserita", "ifood-caserita").parte, "semConfirmacao");
  /* Outra conexao, outro foco ou nada: a pagina nao faz nada sozinha (e nunca le o iFood). */
  assert.deepEqual(lerChegada("canais.ler:ifood-dom-vitorio", "ifood-caserita"), { parte: null, ler: false, resultado: false, filtro: "all" });
  assert.deepEqual(lerChegada("produto.nome:p1", "ifood-caserita").parte, null);
  assert.deepEqual(lerChegada(null, "ifood-caserita").ler, false);
});

test("o resultado da publicacao so responde ao 'Ver se chegou' da mudanca feita antes dela", () => {
  const { resultadoResponde } = conexoes;
  /* Publicou as 100: levou o cardapio de entao. */
  assert.equal(resultadoResponde(100, 50), true, "a mudanca das 50 foi junto");
  assert.equal(resultadoResponde(100, 100), true);
  assert.equal(resultadoResponde(100, null), true, "sem mudanca na visita, o resultado vale");
  /* A pausa das 150 saiu depois: o resultado das 100 nao fala dela (vai a Sem confirmacao). */
  assert.equal(resultadoResponde(100, 150), false);
  assert.equal(resultadoResponde(null, 150), false, "sem publicacao na visita, nada a mostrar");
  assert.equal(resultadoResponde(null, null), false);
});

test("o 'Ver se chegou' da coluna e do lote: abre a pagina da conexao no resultado, de qualquer lugar, e o voltar devolve a mesma tela", async () => {
  const { lerChegada } = conexoes;
  const { LUGAR_PADRAO, lugarDoDestino, chegadaDoPedido } = rota;
  pedidosDoVer.length = 0;
  const vista = await mount(publico.VerSeChegou, { conexao: "ifood-caserita" });
  try {
    const botao = vista.element.querySelector("button.cdk-go");
    assert.ok(botao, "o ir da casa (IrPara), nunca o atalho para Integracoes");
    assert.ok(!vista.element.querySelector("a[href]"), "nenhum link para fora do Cardapio");
    assert.equal(botao.textContent, pt("Ver se chegou [>]"));
    assert.equal(traduzir(catalogoEn, "cardapio.casa.canais.verSeChegou"), pt("See if it arrived [>]"));
    await click(botao);
    assert.equal(pedidosDoVer.length, 1);
    const { destino, opcoes } = pedidosDoVer[0];
    assert.deepEqual(opcoes, { modo: "push", chegada: { foco: "canais.resultado:ifood-caserita" } });
    /* A pagina le o pedido: o resultado desta visita (senao, Sem confirmacao); nunca "Ver o que muda". */
    assert.deepEqual(lerChegada(opcoes.chegada.foco, "ifood-caserita"), { parte: "publicar", ler: false, resultado: true, filtro: "all" });

    /* De Produtos com um filtro: a pagina abre, e o voltar ("Produtos") volta ao mesmo filtro. */
    const emProdutos = { ...LUGAR_PADRAO, area: "produtos", filtro: "pausados", ordem: "nome" };
    const naConexao = lugarDoDestino(emProdutos, destino);
    assert.deepEqual([naConexao.area, naConexao.pagina, naConexao.conexao, naConexao.produto], ["canais", "conexao", "ifood-caserita", null]);
    const chegada = chegadaDoPedido(emProdutos, naConexao, { veioDe: null, foco: null, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null }, opcoes.chegada);
    assert.equal(chegada.veioDe, "produtos", "o voltar da pagina diz Produtos");
    assert.equal(chegada.foco, "canais.resultado:ifood-caserita");
    const deVolta = lugarDoDestino(naConexao, { area: chegada.veioDe, pagina: null, conexao: null });
    assert.deepEqual([deVolta.area, deVolta.pagina, deVolta.filtro, deVolta.ordem], ["produtos", null, "pausados", "nome"]);

    /* Com o produto aberto (a coluna tambem aparece la): o pedido fecha o produto, senao o endereco
       normalizado volta ao produto e a pagina da conexao nunca abre. */
    const noProduto = { ...LUGAR_PADRAO, area: "produtos", pagina: "produto", produto: "p8", bloco: "nome" };
    const doProduto = lugarDoDestino(noProduto, destino);
    assert.deepEqual([doProduto.pagina, doProduto.produto, doProduto.bloco, doProduto.conexao], ["conexao", null, null, "ifood-caserita"]);
    const semFecharOProduto = { area: destino.area, pagina: destino.pagina, conexao: destino.conexao };
    assert.equal(lugarDoDestino(noProduto, semFecharOProduto).pagina, "produto", "o porque do produto: null");
    const agoraNoProduto = { veioDe: "produtos", foco: null, serie: null, miniatura: null, realcar: null, termo: null, doProduto: null };
    assert.equal(chegadaDoPedido(noProduto, doProduto, agoraNoProduto, opcoes.chegada).veioDe, "produtos");

    /* De Complementos com o grupo aberto: o grupo fica para a volta. */
    const emComplementos = { ...LUGAR_PADRAO, area: "complementos", grupo: "g-bordas" };
    const deComplementos = lugarDoDestino(emComplementos, destino);
    assert.deepEqual([deComplementos.pagina, deComplementos.grupo], ["conexao", "g-bordas"]);
    assert.deepEqual(
      [lugarDoDestino(deComplementos, { area: "complementos", pagina: null, conexao: null }).area, lugarDoDestino(deComplementos, { area: "complementos", pagina: null, conexao: null }).grupo],
      ["complementos", "g-bordas"],
    );

    /* Sem conexao que publica, nada aparece (nem o espaco do ir). */
    await vista.render({ conexao: null });
    assert.ok(!vista.element.querySelector("button"), "sem conexao, sem ir");
    assert.equal(vista.element.textContent, "");
  } finally {
    await vista.unmount();
  }
  /* O mesmo pedido para quem desenha o proprio botao (a coluna). */
  const pedidos = [];
  publico.irAoResultado((destino, opcoes) => pedidos.push([destino, opcoes]), "ifood-sabor-que-vicia");
  assert.deepEqual(pedidos, [[{ area: "canais", pagina: "conexao", conexao: "ifood-sabor-que-vicia", produto: null }, { modo: "push", chegada: { foco: "canais.resultado:ifood-sabor-que-vicia" } }]]);
});

test("as fileiras dos cartoes sao harmonicas: 3 por fileira a 1920, 2 a 1366, a ultima estica", () => {
  const { vaosDosCartoes } = conexoes;
  assert.deepEqual(vaosDosCartoes(3), { tres: [20, 20, 20], dois: [30, 30, 60] });
  assert.deepEqual(vaosDosCartoes(4), { tres: [30, 30, 30, 30], dois: [30, 30, 30, 30] });
  assert.deepEqual(vaosDosCartoes(5), { tres: [20, 20, 20, 30, 30], dois: [30, 30, 30, 30, 60] });
  assert.deepEqual(vaosDosCartoes(1), { tres: [60], dois: [60] });
  for (const quantos of [1, 2, 3, 4, 5, 6, 7]) {
    const { tres, dois } = vaosDosCartoes(quantos);
    assert.equal(tres.reduce((soma, vao) => soma + vao, 0) % 60, 0, `tres de ${quantos}`);
    assert.equal(dois.reduce((soma, vao) => soma + vao, 0) % 60, 0, `dois de ${quantos}`);
  }
});

test("o lider segue a lente: um iFood que publica, varios ('Qual iFood?'), nenhum que publica, nenhuma conexao", () => {
  const conexao = (publicId, provedor, papel) => ({ publicId, provedor, papel, loja: null, nome: publicId, comissaoBps: null, comissaoEntregaIfoodBps: null, taxaPagamentoBps: null, ultimaConversa: null });
  const { liderDosCanais } = conexoes;
  assert.deepEqual(liderDosCanais([]), { tipo: "conectar" });
  assert.equal(liderDosCanais([conexao("a", "ifood", "publica"), conexao("n", "99food", "so-pedidos")]).tipo, "publicar");
  assert.equal(liderDosCanais([conexao("a", "ifood", "publica"), conexao("b", "ifood", "publica")]).tipo, "qual");
  assert.equal(liderDosCanais([conexao("a", "ifood", "com-erro")]), null);
  assert.equal(t("cardapio.casa.canais.lider.verOQueMuda", { conexao: "iFood da Caserita" }), "Ver o que muda no iFood da Caserita");
});

test("a comissao, a conversa e a margem no canal (ausente nunca vira zero)", () => {
  const { comissaoDa, margemNoCanal, cortarNome, nomesQueNaoCabem } = conexoes;
  const comissao = comissaoDa({ comissaoBps: 1200, taxaPagamentoBps: 320 });
  assert.equal(t(comissao.key, comissao.params), pt("Comiss[a~]o estimada 12 % [.] pagamento 3,2 %"));
  assert.equal(t(comissaoDa({ comissaoBps: null, taxaPagamentoBps: 320 }).key), pt("Comiss[a~]o n[a~]o configurada"));
  assert.equal(
    t("cardapio.casa.canais.cartao.conversa.hoje", { canal: t("cardapio.casa.canais.canalComArtigo.ifood"), hora: "18:02" }),
    pt("[U']ltima conversa com o iFood: hoje, 18:02."),
  );
  /* R$ 69,90 com custo de R$ 32,00 e 15,2 % de taxa: R$ 10,62 da taxa, sobra R$ 27,28 (39 %). */
  assert.deepEqual(margemNoCanal(6990, 3200, { comissaoBps: 1200, taxaPagamentoBps: 320 }), { margem: 2728, porcento: 39 });
  assert.equal(margemNoCanal(6990, null, { comissaoBps: 1200, taxaPagamentoBps: 320 }), null);
  assert.equal(margemNoCanal(6990, 3200, { comissaoBps: null, taxaPagamentoBps: 320 }), null);
  const longo = "Combo Artesanal Duplo Bacon com Batata Rustica e Refrigerante Lata";
  const corte = cortarNome(longo, 50);
  assert.equal(corte.fica.length, 50);
  assert.equal(corte.fica + corte.perde, longo);
  assert.deepEqual(
    nomesQueNaoCabem([{ id: "a", name: longo, isActive: true }, { id: "b", name: "Kuat", isActive: true }, { id: "c", name: longo, isActive: false }], 50).map((item) => item.id),
    ["a"],
  );
  assert.equal(t("cardapio.casa.canais.regra.nomes.passam99", { count: 2 }), "2 nomes passam de 50 letras: a 99Food corta.");
});

test("as frases do quadro (a conceito 4.8): regras, contas e os 'Ver'", () => {
  assert.equal(t("cardapio.casa.canais.regra.preco.casa", { count: 58 }), pt("58 v[a~]o com o pre[c,]o da loja"));
  assert.equal(t("cardapio.casa.canais.regra.preco.proprio", { count: 3 }), pt("3 com pre[c,]o pr[o']prio"));
  assert.equal(t("cardapio.casa.canais.regra.ver", { count: 58 }), pt("Ver os 58 [>]"));
  assert.equal(t("cardapio.casa.canais.cartao.semConfirmacao", { count: 2 }), pt("2 altera[c,][o~]es sem confirma[c,][a~]o [.]"));
  assert.equal(t("cardapio.casa.canais.cartao.divergencias", { count: 3 }), pt("3 diverg[e^]ncias de pre[c,]o com o iFood [.]"));
  assert.equal(t("cardapio.casa.canais.regra.trazer.doIfood"), pt("Do iFood: at[e'] 300 itens; nada [e'] apagado."));
  assert.equal(t("cardapio.casa.canais.cartao.noventaENove.naoLeva"), pt("N[a~]o leva foto nem meio a meio. Item pausado some at[e'] voltar."));
  assert.equal(t("cardapio.casa.canais.publicar.publicando"), pt("Publicando item por item[...]"));
  assert.equal(t("cardapio.casa.canais.publicar.codigoAjuda"), pt("Cole o c[o']digo acima: [e'] a trava contra publicar na loja errada."));
  assert.equal(t("cardapio.casa.canais.trazer.praca.rotulo"), pt("Pra[c,]a dos produtos novos"));
  assert.equal(t("cardapio.casa.canais.regra.preco.seta", { loja: "R$ 60,90", canal: "R$ 69,90" }), pt("R$ 60,90 [->] R$ 69,90"));
  /* Os dois idiomas tem as mesmas folhas no ramo de Canais. */
  const folhas = (no, prefixo = "") =>
    Object.entries(no).flatMap(([chave, filho]) => (filho && typeof filho === "object" ? folhas(filho, `${prefixo}${chave}.`) : [`${prefixo}${chave}`]));
  assert.deepEqual(folhas(ler(catalogo, "cardapio.casa.canais")).sort(), folhas(ler(catalogoEn, "cardapio.casa.canais")).sort());
});

test("o valor da parte 'Canais': quem recebe, e o preco do iFood so depois de lido", () => {
  const conexao = (publicId, provedor, papel, loja = null) => ({ publicId, provedor, papel, loja, nome: publicId, comissaoBps: null, comissaoEntregaIfoodBps: null, taxaPagamentoBps: null, ultimaConversa: null });
  const produto = { id: "p0", category: { id: "casc0", name: "Pizzas", brands: [], mainStoreHidden: false } };
  const ctx = (lista, editarConfig = true) => ({ pode: { editarConfig }, conexoes: lista });
  const frase = (texto) => (texto ? semEspacoDuro(t(texto.key, texto.params)) : null);
  const ambas = [conexao("ifood-caserita", "ifood", "publica"), conexao("99food-caserita", "99food", "so-pedidos")];
  assert.equal(valor.valorCanais(produto, ctx(ambas, false)), null);
  assert.equal(frase(valor.valorCanais(produto, ctx([]))), "nenhum canal");
  assert.equal(frase(valor.valorCanais(produto, ctx([conexao("ifood-dom", "ifood", "publica", "b-dom")]))), "nenhum canal");
  assert.equal(frase(valor.valorCanais(produto, ctx(ambas))), "iFood e 99Food");
  assert.equal(frase(valor.valorCanais(produto, ctx([conexao("99food-caserita", "99food", "so-pedidos")]))), "99Food");
  valor.lembrarPrecosDoCanal("ifood-caserita", [{ productId: "p0", channelPriceCents: null }]);
  assert.equal(frase(valor.valorCanais(produto, ctx(ambas))), pt("iFood igual [a`] loja e 99Food"));
  const versao = valor.versaoDosPrecosConhecidos();
  let avisos = 0;
  const parar = valor.assinarPrecosConhecidos(() => {
    avisos += 1;
  });
  valor.lembrarPrecosDoCanal("ifood-caserita", [{ productId: "p0", channelPriceCents: 6990 }]);
  parar();
  assert.equal(avisos, 1);
  assert.equal(valor.versaoDosPrecosConhecidos(), versao + 1);
  assert.equal(frase(valor.valorCanais(produto, ctx(ambas))), "iFood R$ 69,90 e 99Food");
  assert.equal(frase(valor.valorCanais(produto, ctx([ambas[0]]))), "iFood R$ 69,90");
});

/* ------------------------------ os ganchos, montados ------------------------ */

const PODE = { ver: true, verConfig: true, editarConfig: true, canais: true, editar: true };
/* A casa falsa dos ganchos: `acompanhar` conta quantas gravacoes estao DENTRO dele agora. */
const casaFalsa = {
  pode: PODE,
  dentro: 0,
  fora: [],
  gravacao: {
    acompanhar: async (fazer) => {
      casaFalsa.dentro += 1;
      try {
        return await fazer();
      } finally {
        casaFalsa.dentro -= 1;
      }
    },
  },
  rascunhos: { registrar: () => () => undefined },
};

/**
 * O duble de uma rota que grava confere que a chamada saiu DENTRO de
 * `gravacao.acompanhar` (o selo diz "Salvando..." e a saida espera). A falta
 * fica anotada em `casa.fora`: o gancho engole o erro do duble (vira "Nao foi
 * salvo"), e o teste confere a lista no fim.
 */
function exigirDentro(casa, rota) {
  const dentro = casa.dentro > 0;
  if (!dentro) casa.fora.push(rota);
  assert.ok(dentro, `${rota} saiu fora de gravacao.acompanhar`);
}

function resultadoDaPublicacao(itens) {
  return {
    connectionPublicId: "ifood-caserita",
    catalogId: "cat",
    planFingerprint: HEX,
    startedAt: "2026-11-30T12:00:00.000Z",
    finishedAt: "2026-11-30T12:00:02.000Z",
    categories: [],
    items: itens.map((item) => ({
      localProductId: item.localProductId,
      externalCode: item.externalCode,
      name: item.name,
      categoryName: item.categoryName,
      action: item.action,
      outcome: item.action === "UNCHANGED" ? "UNCHANGED" : "PUBLISHED",
      skipReason: null,
      priceCents: item.priceCents,
      priceSource: item.priceSource,
      priceDeltaCents: item.priceDeltaCents,
      status: item.status,
      providerRef: null,
      error: null,
      outcomeKey: null,
      detail: null,
      mappingWritten: true,
      mappingError: null,
      photoWarning: null,
    })),
    orphans: [],
    summary: { published: 7, unchanged: 1, queued: 0, partial: 0, rejected: 0, retryable: 0, unknown: 0, skipped: 0, categoriesCreated: 0, categoriesFailed: 0, categoriesUnconfirmed: 0, mappingsWritten: 7 },
    requiresReview: false,
  };
}

async function montarPublicacao(api) {
  const modulo = loadComponent(`${PASTA}use-publicacao-ifood.ts`, {
    ...LIMITES,
    "../../../../../lib/api": { ApiError, api },
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
    "../../../../../lib/authorization-session": { authenticationTransitionPending: () => false },
    "../../casa-contexto": { useCasa: () => casaFalsa },
  });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = modulo.usePublicacaoIfood({ publicId: "ifood-caserita", provedor: "ifood", papel: "publica" });
    return null;
  }
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const vista = await mount(Sonda, {}, (filho) => React.createElement(QueryClientProvider, { client: cliente }, filho));
  return {
    modulo,
    sonda,
    async fechar() {
      await vista.unmount();
      cliente.clear();
    },
  };
}

async function prepararRitual(sonda) {
  await act(async () => {
    sonda.atual.lerPlano();
  });
  await waitFor(() => sonda.atual.previa !== null, "o plano nao chegou");
  await act(async () => {
    sonda.atual.marcarCiente("variacao", true);
    sonda.atual.marcarCiente("casa", true);
    sonda.atual.setMotivo("Precos da semana revisados.");
    sonda.atual.setConfirmacao("ifood-caserita");
  });
  await flush();
}

test("o plano do iFood so sai do gesto: montar nao le; 'Ver o que muda' le uma vez; publicar manda codigo, motivo e assinatura", async () => {
  const chamadas = { previa: 0, publicar: [] };
  const previa = previaDaPublicacao();
  const api = {
    integrationCatalogPreview: async () => {
      chamadas.previa += 1;
      return previa;
    },
    publishIntegrationCatalog: async (token, publicId, corpo) => {
      exigirDentro(casaFalsa, "publishIntegrationCatalog");
      chamadas.publicar.push({ token, publicId, corpo });
      return resultadoDaPublicacao(previa.plan.items);
    },
  };
  casaFalsa.fora = [];
  const { modulo, sonda, fechar } = await montarPublicacao(api);
  try {
    await flush();
    assert.equal(chamadas.previa, 0, "abrir a pagina nao le o iFood");
    assert.equal(sonda.atual.previa, null);
    assert.equal(sonda.atual.ritual.oferecido, false);
    await act(async () => {
      sonda.atual.lerPlano();
    });
    await waitFor(() => sonda.atual.previa !== null, "o plano nao chegou");
    assert.equal(chamadas.previa, 1);
    assert.equal(sonda.atual.vencido, false);
    assert.equal(sonda.atual.ritual.oferecido, true);
    assert.deepEqual(sonda.atual.ritual.faltas, ["riscos", "motivo", "codigo"]);
    assert.equal(sonda.atual.ritual.podePublicar, false);
    await act(async () => {
      sonda.atual.marcarCiente("variacao", true);
      sonda.atual.marcarCiente("casa", true);
      sonda.atual.setMotivo("Precos da semana revisados.");
      sonda.atual.setConfirmacao("ifood-caserita");
    });
    await flush();
    assert.equal(sonda.atual.ritual.podePublicar, true);
    assert.equal(modulo.publicadaEm("ifood-caserita"), null, "antes de publicar, nenhuma saida guardada");
    const antesDePublicar = Date.now();
    let feito = false;
    await act(async () => {
      feito = await sonda.atual.publicar();
    });
    assert.equal(feito, true);
    /* O momento da saida fica guardado (o relogio do navegador, o mesmo das mudancas do historico). */
    const saiu = modulo.publicadaEm("ifood-caserita");
    assert.ok(typeof saiu === "number" && saiu >= antesDePublicar && saiu <= Date.now(), `saida fora da hora: ${saiu}`);
    assert.equal(chamadas.publicar.length, 1);
    assert.deepEqual(chamadas.publicar[0], { token: "tk", publicId: "ifood-caserita", corpo: { confirm: "ifood-caserita", reason: "Precos da semana revisados.", planFingerprint: HEX } });
    /* O plano descrevia o iFood antes da escrita: some da tela; o resultado fica (o "Ver se chegou" volta a ele). */
    assert.equal(sonda.atual.previa, null);
    assert.equal(sonda.atual.resultado.items.length, ITENS.length);
    assert.ok(modulo.ultimaPublicacao("ifood-caserita") === sonda.atual.resultado);
    assert.equal(chamadas.previa, 1, "publicar nao le o plano de novo sozinho");
    assert.deepEqual(casaFalsa.fora, [], "publicar saiu dentro de gravacao.acompanhar");
  } finally {
    await fechar();
  }
});

test("o 409 do cardapio que mudou derruba o ritual; o passo extra pede confirmar e deixa repetir", async () => {
  const respostas = [new ApiError("Forbidden", 403, { code: "MFA_STEP_UP_REQUIRED" }), new ApiError("Conflict", 409, { code: "CATALOG_PLAN_CHANGED" })];
  const api = {
    integrationCatalogPreview: async () => previaDaPublicacao(),
    publishIntegrationCatalog: async () => {
      exigirDentro(casaFalsa, "publishIntegrationCatalog");
      throw respostas.shift();
    },
  };
  casaFalsa.fora = [];
  const { sonda, fechar } = await montarPublicacao(api);
  try {
    await prepararRitual(sonda);
    await act(async () => {
      await sonda.atual.publicar();
    });
    assert.equal(sonda.atual.conflito, "confirmar");
    assert.equal(sonda.atual.ritual.podePublicar, true, "confirmar a identidade nao zera o ritual");
    await act(async () => {
      await sonda.atual.publicar();
    });
    assert.equal(sonda.atual.conflito, "mudou");
    assert.equal(sonda.atual.ritual.oferecido, false, "com o plano velho, o ritual some ate ler de novo");
    assert.equal(sonda.atual.ritual.podePublicar, false);
    assert.deepEqual(casaFalsa.fora, [], "as duas tentativas sairam dentro de gravacao.acompanhar");
  } finally {
    await fechar();
  }
});

test("o preco do canal: vazio volta ao preco da loja (DELETE), zero grava zero (PUT), o mesmo valor nao grava", async () => {
  const chamadas = [];
  const lista = JSON.parse(JSON.stringify(LISTA_DE_PRECOS));
  /* O servidor falso guarda a decisao: a releitura depois de gravar devolve o que foi gravado. */
  const linha = (id, centavos) => {
    const antes = lista.products.find((item) => item.productId === id);
    const nova = {
      ...antes,
      channelPriceCents: centavos,
      publishedPriceCents: centavos ?? antes.housePriceCents,
      priceSource: centavos === null ? "HOUSE_PRICE" : "CHANNEL_PRICE",
    };
    lista.products = lista.products.map((item) => (item.productId === id ? nova : item));
    return nova;
  };
  const api = {
    channelPrices: async () => JSON.parse(JSON.stringify(lista)),
    setChannelPrice: async (_token, publicId, produto, corpo) => {
      exigirDentro(casaFalsa, "setChannelPrice");
      chamadas.push(["PUT", publicId, produto, corpo.priceCents]);
      return linha(produto, corpo.priceCents);
    },
    clearChannelPrice: async (_token, publicId, produto) => {
      exigirDentro(casaFalsa, "clearChannelPrice");
      chamadas.push(["DELETE", publicId, produto]);
      return linha(produto, null);
    },
  };
  casaFalsa.fora = [];
  const valorDoGancho = loadComponent(`${PASTA}valor-canais.ts`, LIMITES);
  const modulo = loadComponent(`${PASTA}use-preco-no-canal.ts`, {
    ...LIMITES,
    "../../../../../lib/api": { ApiError, api },
    "react-i18next": i18nFalso,
    "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
    "../../../../../lib/authorization-session": { authenticationTransitionPending: () => false },
    "../../casa-contexto": { useCasa: () => casaFalsa },
    "../../use-gravacao": { useGravacao: () => ({ gravacao: null, gravar: async (fazer) => fazer(), tentar: null }) },
    "./valor-canais": valorDoGancho,
  });
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = modulo.usePrecoNoCanal("ifood-caserita");
    return null;
  }
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const vista = await mount(Sonda, {}, (filho) => React.createElement(QueryClientProvider, { client: cliente }, filho));
  try {
    await waitFor(() => sonda.atual.lista !== null, "a lista nao chegou");
    const produto = { id: "p0", category: { id: "casc0", name: "Pizzas", brands: [], mainStoreHidden: false } };
    const conexao = { publicId: "ifood-caserita", provedor: "ifood", papel: "publica", loja: null, nome: "iFood Caserita" };
    const texto = valorDoGancho.valorCanais(produto, { pode: { editarConfig: true }, conexoes: [conexao] });
    assert.equal(semEspacoDuro(t(texto.key, texto.params)), "iFood R$ 69,90", "o que a grade leu chega ao valor da parte Canais");
    let saida;
    await act(async () => {
      saida = await sonda.atual.gravar("p0", null);
    });
    assert.equal(saida.ok, true);
    await act(async () => {
      saida = await sonda.atual.gravar("p1", 0);
    });
    await act(async () => {
      saida = await sonda.atual.gravar("p1", null);
    });
    assert.deepEqual(chamadas, [
      ["DELETE", "ifood-caserita", "p0"],
      ["PUT", "ifood-caserita", "p1", 0],
      ["DELETE", "ifood-caserita", "p1"],
    ]);
    /* Sem decisao, apagar nao chama nada; o mesmo valor ja decidido tambem nao. */
    const antes = chamadas.length;
    await act(async () => {
      saida = await sonda.atual.gravar("p6", null);
    });
    await act(async () => {
      saida = await sonda.atual.gravar("p9", 0);
    });
    assert.equal(chamadas.length, antes);
    assert.equal(saida.ok, true);
    assert.deepEqual(casaFalsa.fora, [], "o PUT e o DELETE sairam dentro de gravacao.acompanhar");
  } finally {
    await vista.unmount();
    cliente.clear();
  }
});

/* ------------------------------ a regra unica dos nomes e as conexoes da lente ------------------------------ */

const umaConexao = (publicId, provedor, papel, loja = null) => ({
  publicId,
  provedor,
  papel,
  loja,
  nome: publicId,
  comissaoBps: null,
  comissaoEntregaIfoodBps: null,
  taxaPagamentoBps: null,
  ultimaConversa: null,
});

test("a regra do nome que nao cabe e uma so: a 99Food que recebe o cardapio da lente, por letra de verdade; Canais so mostra o iFood e a 99Food", () => {
  const { limiteDaLente, letrasDoNome, conexoesDaLente, partesDaConexao, recebeNa99Food, recebeOCardapio } = conexoes;
  const caserita = { id: null, todas: false };
  const dom = { id: "b-dom", todas: false };
  const todas = { id: null, todas: true };
  assert.equal(limiteDaLente([umaConexao("if-cas", "ifood", "publica")], caserita, true), 100, "so o iFood: o teto dele");
  assert.equal(limiteDaLente([umaConexao("if-cas", "ifood", "publica"), umaConexao("99-cas", "99food", "so-pedidos")], caserita, true), 50);
  assert.equal(limiteDaLente([umaConexao("99-cas", "99food", "desconectada")], caserita, true), 100, "a desconectada nao corta nada");
  assert.equal(limiteDaLente([umaConexao("99-cas", "99food", "com-erro")], caserita, true), 50, "com erro ainda recebe o cardapio");
  const daDom = [umaConexao("if-cas", "ifood", "publica"), umaConexao("99-dom", "99food", "so-pedidos", "b-dom")];
  assert.equal(limiteDaLente(daDom, caserita, true), 100, "a 99Food de outra loja nao corta a lente da Caserita");
  assert.equal(limiteDaLente(daDom, dom, true), 50);
  assert.equal(limiteDaLente(daDom, todas, true), 50, "em Todas as marcas, qualquer uma");
  assert.equal(limiteDaLente(daDom, caserita, false), 50, "sem marcas, a filial inteira");
  /* Letra de verdade e sem o espaco das pontas: o acento composto e o desenho contam um. */
  assert.equal(letrasDoNome("  Kuat 2 litros "), 13);
  assert.equal(letrasDoNome("Pizza " + String.fromCodePoint(0x1f355)), 7);
  assert.equal(letrasDoNome("Pa" + String.fromCharCode(0xe7) + "oca"), 6);
  /* A integracao que nao recebe o cardapio (nota fiscal, caixa de fora) fica fora de Canais. */
  const comFiscal = [umaConexao("fiscal", "outro", "so-pedidos"), ...daDom];
  assert.deepEqual(conexoesDaLente(comFiscal, todas, true).map((item) => item.publicId), ["if-cas", "99-dom"]);
  assert.deepEqual(conexoesDaLente(comFiscal, caserita, false).map((item) => item.publicId), ["if-cas", "99-dom"]);
  /* Numa loja, a regra de loja e a do limite (`daLojaDaLente`, da ficha): a conexao sem marca e da principal. */
  assert.deepEqual(conexoesDaLente(comFiscal, caserita, true).map((item) => item.publicId), ["if-cas"], "na Caserita, so o iFood dela");
  assert.deepEqual(conexoesDaLente(comFiscal, dom, true).map((item) => item.publicId), ["99-dom"], "na Dom, so a 99Food dela");
  /* A 99Food que recebe (a regra da ficha, que Canais reexporta para o bloco do produto): a desconectada nao. */
  assert.equal(recebeNa99Food(umaConexao("99-cas", "99food", "so-pedidos")), true);
  assert.equal(recebeNa99Food(umaConexao("99-cas", "99food", "com-erro")), true);
  assert.equal(recebeNa99Food(umaConexao("99-cas", "99food", "desconectada")), false);
  assert.equal(recebeNa99Food(umaConexao("if-cas", "ifood", "publica")), false);
  assert.equal(recebeOCardapio({ provedor: "outro" }), false);
  assert.deepEqual(partesDaConexao({ provedor: "ifood" }), ["publicar", "trazer", "preco", "semConfirmacao"]);
  assert.deepEqual(partesDaConexao({ provedor: "99food" }), ["comoChega", "nomes"]);
  assert.deepEqual(partesDaConexao({ provedor: "outro" }), [], "nunca as regras da 99Food para outra conexao");
});

/* ------------------------------ a tela montada ------------------------------ */

const textoDe = (no) => (no?.textContent ?? "").replace(/\s+/g, " ").trim();

/*
 * O servidor falso dos precos de canal: guarda a decisao e recusa o que estiver
 * na fila de falhas. `quemConta` e a casa que conta o "dentro" do acompanhar
 * (a casa da tela, ou o contador da casa de verdade).
 */
function servidorDePrecos(quemConta = () => casaDaTela) {
  const lista = JSON.parse(JSON.stringify(LISTA_DE_PRECOS));
  const chamadas = [];
  const falhas = [];
  const gravar = (id, centavos) => {
    const antes = lista.products.find((item) => item.productId === id);
    const nova = {
      ...antes,
      channelPriceCents: centavos,
      publishedPriceCents: centavos ?? antes.housePriceCents,
      priceSource: centavos === null ? "HOUSE_PRICE" : "CHANNEL_PRICE",
      decidedAt: centavos === null ? null : antes.decidedAt,
    };
    lista.products = lista.products.map((item) => (item.productId === id ? nova : item));
    return nova;
  };
  const api = {
    channelPrices: async () => JSON.parse(JSON.stringify(lista)),
    setChannelPrice: async (_token, publicId, produto, corpo) => {
      exigirDentro(quemConta(), "setChannelPrice");
      chamadas.push(["PUT", publicId, produto, corpo.priceCents]);
      const falha = falhas.shift();
      if (falha) throw falha;
      return gravar(produto, corpo.priceCents);
    },
    clearChannelPrice: async (_token, publicId, produto) => {
      exigirDentro(quemConta(), "clearChannelPrice");
      chamadas.push(["DELETE", publicId, produto]);
      const falha = falhas.shift();
      if (falha) throw falha;
      return gravar(produto, null);
    },
    integrationConnections: async () => [],
    catalogUncertainCommands: async () => ({ items: [], hasMore: false, executionRevision: 0 }),
    integrationReconciliationIssues: async () => [],
  };
  return { api, chamadas, falhas };
}

const CONEXAO_IFOOD = { ...umaConexao("ifood-caserita", "ifood", "publica"), nome: "iFood Caserita", comissaoBps: 1200, taxaPagamentoBps: 320 };
const PIZZA = {
  id: "p0",
  name: "Pizza Tradicional Grande",
  priceCents: 6090,
  builderKind: "NONE",
  modifierGroups: [],
  isActive: true,
  isAvailable: true,
  imageUrl: null,
  costCents: null,
  category: { id: "casc0", name: "Pizzas", brands: [], mainStoreHidden: false },
};

/*
 * A casa de mentira da tela: guarda as idas, os rascunhos, as tentativas e as
 * falhas por fora registradas, e as travas das acoes. `acompanhar` conta as
 * gravacoes e quantas estao DENTRO dele agora. `registrarFalha` segue a regra
 * da casa de verdade: a chave entra em `gravacao.falhas`, o registro novo da
 * mesma chave toma o lugar do velho e so o registro de agora sai.
 */
function casaDosCanais() {
  const rascunhosDosCampos = new Map();
  const casa = {
    segundaOnda: false,
    pode: { ...PODE },
    data: { groupsById: new Map(), allProducts: [PIZZA], products: [PIZZA], stations: [], lens: { enabled: true, brands: [], activeBrandId: null } },
    conexoes: [CONEXAO_IFOOD],
    lojaDaLente: { id: null, nome: "Caserita", todas: false, cor: null },
    lugar: { area: "canais", pagina: null, produto: null, bloco: null, agrupar: null, filtro: null, ordem: "loja", lista: null, grupo: null, categoria: null, conexao: null },
    chegada: { veioDe: null, foco: null, serie: null, miniatura: null, realcar: null },
    largura: "larga",
    historico: { entries: [] },
    idas: [],
    registrados: [],
    tentativas: [],
    falhasDeFora: [],
    /* [o que, chave, quantas gravacoes estavam dentro do acompanhar naquela hora] */
    momentosDaFalha: [],
    travas: [],
    travados: new Set(),
    acompanhados: 0,
    dentro: 0,
    fora: [],
    ir: (destino, opcoes) => casa.idas.push({ destino, opcoes }),
    abrirProduto: () => undefined,
    coluna: { marcar: () => undefined },
    actions: {
      isPending: () => false,
      lock: (ids, ligado) => {
        casa.travas.push([[...ids], ligado]);
        for (const id of ids) {
          if (ligado) casa.travados.add(id);
          else casa.travados.delete(id);
        }
      },
    },
    gravacao: {
      estado: "ok",
      hora: null,
      falhas: [],
      terminando: false,
      saida: null,
      registrarTentativa: (chave, tentar) => {
        const registro = [chave, tentar];
        casa.tentativas.push(registro);
        return () => {
          casa.tentativas = casa.tentativas.filter((outro) => outro !== registro);
        };
      },
      registrarFalha: (chave, nome, tentar) => {
        casa.momentosDaFalha.push(["registrar", chave, casa.dentro]);
        const registro = [chave, nome, tentar];
        casa.falhasDeFora = [...casa.falhasDeFora.filter(([outra]) => outra !== chave), registro];
        if (!casa.gravacao.falhas.includes(chave)) casa.gravacao.falhas.push(chave);
        return () => {
          if (!casa.falhasDeFora.includes(registro)) return;
          casa.momentosDaFalha.push(["soltar", chave, casa.dentro]);
          casa.falhasDeFora = casa.falhasDeFora.filter((outro) => outro !== registro);
          casa.gravacao.falhas.splice(casa.gravacao.falhas.indexOf(chave), 1);
        };
      },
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
        const registro = [id, rotulo.key, rotulo.params?.nome ?? null];
        casa.registrados.push(registro);
        return () => {
          casa.registrados = casa.registrados.filter((outro) => outro !== registro);
        };
      },
    },
    campos: {
      lerRascunho: (chave) => rascunhosDosCampos.get(chave),
      guardarRascunho: (chave, valor) => (valor === undefined ? rascunhosDosCampos.delete(chave) : rascunhosDosCampos.set(chave, valor)),
      focar: () => undefined,
    },
  };
  return casa;
}

let casaDaTela = casaDosCanais();
let apiDaTela = {};
let trocaPendente = false;
const STUBS_DA_TELA = {
  ...LIMITES,
  "../../../../../lib/api": { ApiError, api: new Proxy({}, { get: (_alvo, nome) => apiDaTela[nome] }) },
  "react-i18next": i18nFalso,
  "../../../../../auth/use-auth": { useAuth: () => ({ token: "tk" }) },
  "../../../../../lib/authorization-session": { authenticationTransitionPending: () => trocaPendente, onAuthenticationTransition: () => () => undefined },
  "../../casa-contexto": {
    useCasa: () => casaDaTela,
    useCasaSeHouver: () => casaDaTela,
    useSegundaOnda: () => casaDaTela.segundaOnda === true,
    CasaProvedor: ({ children }) => children,
  },
  "../../../hooks/use-cardapio-data": { PRODUCTS_KEY: ["products", "menu", "all"] },
  "../../casa-registro": { areaDe: (id) => ({ id, rotulo: "cardapio.casa.canais.rotulo", pergunta: "cardapio.casa.canais.pergunta", tom: "muted" }) },
  "../../movimento/pagina-que-vira": { usePaginaQueVira: () => undefined },
};

function comCliente() {
  const cliente = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return { cliente, embrulhar: (filho) => React.createElement(QueryClientProvider, { client: cliente }, filho) };
}

const ROTULO_DO_VOLTAR = () => t("cardapio.casa.canais.preco.voltarDe", { nome: "Pizza Tradicional Grande" });
const botaoComRotulo = (raiz, rotulo) => [...(raiz?.querySelectorAll("button") ?? [])].find((botao) => botao.getAttribute("aria-label") === rotulo) ?? null;

test("'Voltar ao preco da loja' recusado na grade: a recusa fica na linha e e falha da casa (nunca rascunho), com Tentar de novo que apaga de novo, na linha ou na pergunta de saida (com o campo e sem ele, na conexao desconectada)", async () => {
  const { PrecoSoNoIfood } = loadComponent(`${PASTA}PrecoSoNoIfood.tsx`, STUBS_DA_TELA);
  const { usePrecoNoCanal } = loadComponent(`${PASTA}use-preco-no-canal.ts`, STUBS_DA_TELA);
  function Grade({ status }) {
    const precos = usePrecoNoCanal("ifood-caserita");
    return React.createElement(PrecoSoNoIfood, { conexao: CONEXAO_IFOOD, status, precos, filtroInicial: "all" });
  }
  const chave = "canal:ifood-caserita:p0:price";
  for (const status of [null, "DISCONNECTED"]) {
    casaDaTela = casaDosCanais();
    const servidor = servidorDePrecos();
    apiDaTela = servidor.api;
    servidor.falhas.push(new ApiError("x", 0, null));
    const { cliente, embrulhar } = comCliente();
    const vista = await mount(Grade, { status }, embrulhar);
    const linha = () => vista.element.querySelector('li[data-produto="p0"]');
    const voltar = () => botaoComRotulo(linha(), ROTULO_DO_VOLTAR());
    try {
      await waitFor(() => voltar() !== null, `a grade nao chegou (${status})`);
      assert.equal(Boolean(linha().querySelector("input")), status === null, "o campo so existe com a conexao ligada");
      await click(voltar());
      await waitFor(() => linha().querySelector(".cda-can-recusa") !== null, `a recusa da volta nao apareceu na linha (${status})`);
      assert.equal(textoDe(linha().querySelector(".cda-can-recusa__texto")), pt("N[a~]o foi salvo: confira a internet."));
      const tentar = linha().querySelector(".cda-can-recusa .cdf-field__retry");
      assert.ok(tentar, "a recusa tem Tentar de novo");
      assert.equal(textoDe(tentar), t("cardapio.casa.comum.tentarDeNovo"));
      assert.ok(linha().querySelector(".cdf-money.is-error") === null, "o campo nao mostra a recusa da volta (o tentar dele nao mandaria nada)");
      /* A casa sabe: e falha (o selo diz "Nao foi salvo"), nunca rascunho ("Alteracao nao salva"), com o nome da pergunta de saida. */
      assert.deepEqual(casaDaTela.registrados, [], "a recusa nao e rascunho");
      assert.deepEqual(
        casaDaTela.falhasDeFora.map(([chaveDaFalha, nome]) => [chaveDaFalha, nome]),
        [[chave, pt("pre[c,]o do iFood de Pizza Tradicional Grande")]],
      );
      assert.deepEqual(casaDaTela.gravacao.falhas, [chave]);
      assert.deepEqual(casaDaTela.tentativas, [], "o tentar da saida e o da falha registrada: um so por chave");
      if (status === null) {
        await click(tentar);
      } else {
        /* O "Tentar de novo" da pergunta de saida roda o tentar registrado com a falha: repete a volta. */
        const [, , tentarDaSaida] = casaDaTela.falhasDeFora[0];
        await act(async () => {
          tentarDaSaida();
        });
        await flush();
      }
      await waitFor(() => voltar() === null, `o Tentar de novo nao voltou ao preco da loja (${status})`);
      assert.deepEqual(servidor.chamadas, [
        ["DELETE", "ifood-caserita", "p0"],
        ["DELETE", "ifood-caserita", "p0"],
      ]);
      assert.ok(linha().querySelector(".cda-can-recusa") === null, "a recusa saiu");
      assert.deepEqual(casaDaTela.falhasDeFora, [], "o envio que passou soltou a falha");
      assert.deepEqual(casaDaTela.gravacao.falhas, []);
      assert.deepEqual(
        casaDaTela.momentosDaFalha.map(([oQue, chaveDaFalha, dentro]) => [oQue, chaveDaFalha, dentro > 0]),
        [
          ["registrar", chave, true],
          ["soltar", chave, true],
        ],
        "registrar e soltar dentro do acompanhar: a saida que espera nunca ve nada gravando e nada falho no meio",
      );
      assert.deepEqual(casaDaTela.fora, [], "os dois DELETE sairam dentro de gravacao.acompanhar");
    } finally {
      await vista.unmount();
      cliente.clear();
    }
  }
});

test("o bloco Canais do produto: a volta recusada aparece embaixo com Tentar de novo; o atalho de publicar abre a pagina da conexao (fecha o produto); sem permissao, a frase e neutra", async () => {
  const BlocoCanaisDoProduto = loadComponent(`${PASTA}BlocoCanaisDoProduto.tsx`, STUBS_DA_TELA).default;
  casaDaTela = casaDosCanais();
  const servidor = servidorDePrecos();
  apiDaTela = servidor.api;
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(BlocoCanaisDoProduto, { produto: PIZZA }, embrulhar);
  const voltar = () => botaoComRotulo(vista.element, ROTULO_DO_VOLTAR());
  const campo = () => vista.element.querySelector('input[data-campo="canais.preco:ifood-caserita:p0"]');
  try {
    await waitFor(() => voltar() !== null, "o preco do iFood nao chegou ao bloco");
    assert.equal(semEspacoDuro(campo().value), "69,90");
    servidor.falhas.push(new ApiError("x", 0, null));
    await click(voltar());
    await waitFor(() => vista.element.querySelector(".cda-can-preco-do-canal .cda-can-recusa") !== null, "a recusa da volta nao apareceu no bloco");
    assert.equal(textoDe(vista.element.querySelector(".cda-can-preco-do-canal .cda-can-recusa__texto")), pt("N[a~]o foi salvo: confira a internet."));
    assert.ok(vista.element.querySelector(".cdf-field__error") === null, "o campo nao oferece o tentar dele, que regravaria o valor de antes e nao mandaria nada");
    await click(vista.element.querySelector(".cda-can-preco-do-canal .cda-can-recusa .cdf-field__retry"));
    await waitFor(() => voltar() === null, "o Tentar de novo nao voltou ao preco da loja");
    assert.deepEqual(servidor.chamadas, [
      ["DELETE", "ifood-caserita", "p0"],
      ["DELETE", "ifood-caserita", "p0"],
    ]);
    await waitFor(() => campo().value === "", "o campo nao voltou ao vazio (igual a loja)");
    assert.ok(vista.element.querySelector(".cda-can-recusa") === null);
    assert.deepEqual(casaDaTela.falhasDeFora, [], "o envio que passou soltou a falha");
    assert.deepEqual(casaDaTela.fora, [], "os dois DELETE sairam dentro de gravacao.acompanhar");

    /* O atalho "Canais" de "Nome, foto e descricao chegam ao iFood quando voce publica em": fecha o produto. */
    const atalho = vista.element.querySelector('.cda-can-nota[data-inv="11.publicar"] button.cdk-go');
    assert.ok(atalho, "o atalho de publicar");
    await click(atalho);
    assert.equal(casaDaTela.idas.length, 1);
    const { destino, opcoes } = casaDaTela.idas[0];
    assert.deepEqual(destino, { area: "canais", pagina: "conexao", conexao: "ifood-caserita", produto: null });
    assert.deepEqual(opcoes, { modo: "push", chegada: { foco: "canais.publicar:ifood-caserita" } });
    const noProduto = { ...rota.LUGAR_PADRAO, area: "produtos", pagina: "produto", produto: "p0", bloco: "canais" };
    const depois = rota.lugarDoDestino(noProduto, destino);
    assert.deepEqual([depois.area, depois.pagina, depois.conexao, depois.produto, depois.bloco], ["canais", "conexao", "ifood-caserita", null, null]);
    assert.equal(conexoes.lerChegada(opcoes.chegada.foco, "ifood-caserita").parte, "publicar");

    /* Sem a permissao do cardapio dos canais: a frase de so leitura e a nota neutra, nunca o aviso. */
    casaDaTela.pode = { ...PODE, canais: false };
    await vista.render({ produto: PIZZA });
    const frase = t("cardapio.casa.estado.canaisSoLeitura");
    assert.equal(frase, pt("Publicar e pre[c,]o do iFood mudam com acesso ao card[a']pio dos canais."));
    const achadas = [...vista.element.querySelectorAll("p")].filter((paragrafo) => paragrafo.textContent === frase);
    assert.equal(achadas.length, 1);
    assert.equal(achadas[0].className, "cda-can-nota");
  } finally {
    await vista.unmount();
    cliente.clear();
  }
});

test("sem permissao, as frases de so leitura de Publicar e de Trazer sao a nota neutra; Sem confirmacao termina sempre no diario da conexao", async () => {
  const { Publicar } = loadComponent(`${PASTA}Publicar.tsx`, STUBS_DA_TELA);
  const { TrazerDoIfood } = loadComponent(`${PASTA}TrazerDoIfood.tsx`, STUBS_DA_TELA);
  const { SemConfirmacao } = loadComponent(`${PASTA}SemConfirmacao.tsx`, STUBS_DA_TELA);
  casaDaTela = casaDosCanais();
  casaDaTela.pode = { ...PODE, canais: false };
  const nada = () => undefined;
  const comum = { aberto: true, lendo: false, erroDaLeitura: null, lidoEm: 1, vencido: false, confirmacao: "", setConfirmacao: nada, motivo: "", setMotivo: nada, marcarCiente: nada, erro: null, conflito: null, resultado: null, lerPlano: nada };
  const publicacaoFalsa = {
    ...comum,
    previa: previaDaPublicacao(),
    cientes: { variacao: false, casa: false },
    publicando: false,
    ritual: { oferecido: true, conexaoImpede: [], podePublicar: false, faltas: [] },
    publicar: async () => false,
  };
  const trazerFalso = {
    ...comum,
    previa: previaDeTrazer(),
    cientes: { casa: false, nome: false },
    praca: "",
    setPraca: nada,
    pracasLigadas: [],
    trazendo: false,
    suportado: true,
    ritual: { oferecido: true, conexaoImpede: [], pedePraca: false, podeTrazer: false, faltas: [] },
    trazer: async () => false,
  };
  const casos = [
    [Publicar, { conexao: CONEXAO_IFOOD, nome: "iFood da Caserita", publicacao: publicacaoFalsa, dourado: false, aoLer: nada, aoIrSemConfirmacao: nada }, "cardapio.casa.estado.canaisSoLeitura"],
    [TrazerDoIfood, { conexao: CONEXAO_IFOOD, nome: "iFood da Caserita", trazer: trazerFalso, dourado: false, aoLer: nada }, "cardapio.casa.canais.trazer.soLeitura"],
  ];
  for (const [Tela, props, chave] of casos) {
    const vista = await mount(Tela, props);
    try {
      const achadas = [...vista.element.querySelectorAll("p")].filter((paragrafo) => paragrafo.textContent === t(chave));
      assert.equal(achadas.length, 1, chave);
      assert.equal(achadas[0].className, "cda-can-nota", `${chave}: falta de permissao nao e aviso`);
      assert.equal([...vista.element.querySelectorAll(".cda-can-aviso")].filter((aviso) => aviso.textContent === t(chave)).length, 0);
    } finally {
      await vista.unmount();
    }
  }
  assert.equal(t("cardapio.casa.canais.trazer.soLeitura"), pt("Trazer do iFood muda com acesso ao card[a']pio dos canais."));

  /* Sem confirmacao: vazia ou com pendencias (e sem a permissao de registrar), o caminho para o diario fica a um toque. */
  const pendencias = (itens, podeResolver) => ({
    podeLer: true,
    podeResolver,
    itens,
    revisao: 7,
    pagina: 1,
    temMais: false,
    lendo: false,
    falhou: false,
    erroDaLeitura: null,
    setPagina: nada,
    reler: nada,
    novaTentativa: nada,
    resolver: async () => ({ ok: false, erro: null }),
  });
  const comando = {
    id: "cmd-1",
    type: "PAUSE_CATALOG_ITEM",
    externalId: "p0",
    merchantRef: "m",
    executionRevision: 1,
    updatedAt: "2026-11-30T12:00:00.000Z",
    createdAt: "2026-11-30T12:00:00.000Z",
    lastError: null,
    providerRef: null,
  };
  for (const [itens, podeResolver] of [
    [[], true],
    [[comando], false],
  ]) {
    const vista = await mount(SemConfirmacao, { conexao: "ifood-caserita", pendencias: pendencias(itens, podeResolver), dourado: false, aoAbrirRegistro: nada });
    try {
      const diario = vista.element.querySelector('a.cdk-out[data-inv-fora="verSeChegou"]');
      assert.ok(diario, `o caminho para o diario (${itens.length} pendencias)`);
      const endereco = diario.getAttribute("href") ?? "";
      assert.ok(endereco.endsWith("/ifood-caserita/activity"), endereco);
      assert.equal(diario.textContent, pt("Atividade do iFood [NE]"));
      assert.equal(textoDe(diario.parentElement), pt("O que foi enviado e o que voltou com erro fica na Atividade do iFood [NE]"));
      if (!itens.length) {
        assert.ok(textoDe(vista.element).includes(pt("Nenhuma altera[c,][a~]o sem confirma[c,][a~]o nesta conex[a~]o.")));
      } else {
        const frase = t("cardapio.casa.canais.semConfirmacao.semPermissao");
        const achadas = [...vista.element.querySelectorAll("p")].filter((paragrafo) => paragrafo.textContent === frase);
        assert.equal(achadas.length, 1);
        assert.equal(achadas[0].className, "cda-can-nota");
      }
    } finally {
      await vista.unmount();
    }
  }
});

test("o cartao 'Nomes que nao cabem' conta pela regra unica da lente: a 99Food desconectada ou de outra loja nao corta", async () => {
  const { QuadroDosCanais } = loadComponent(`${PASTA}CartoesDosCanais.tsx`, STUBS_DA_TELA);
  const { conexoesDaLente } = conexoes;
  const comLetras = (id, letras) => ({ ...PIZZA, id, name: `Combo ${"x".repeat(letras - 6)}` });
  const produtos = [comLetras("a", 54), comLetras("b", 120), { ...PIZZA, id: "c", name: "Kuat 2 litros" }];
  casaDaTela = casaDosCanais();
  casaDaTela.data = { ...casaDaTela.data, products: produtos, allProducts: produtos };
  casaDaTela.conexoes = [
    umaConexao("ifood-cas", "ifood", "publica"),
    umaConexao("99-cas", "99food", "desconectada"),
    umaConexao("99-dom", "99food", "so-pedidos", "b-dom"),
    umaConexao("fiscal", "outro", "so-pedidos"),
  ];
  apiDaTela = servidorDePrecos().api;
  const valorDosNomes = (raiz) => {
    const cartao = [...raiz.querySelectorAll("article.cdk-card")].find((item) => textoDe(item.querySelector(".cdk-card__open")) === t("cardapio.casa.canais.regra.nomes.titulo"));
    return cartao ? textoDe(cartao.querySelector(".cdk-card__val")) : null;
  };
  const lenteDaCaserita = { id: null, nome: "Caserita", todas: false, cor: null };
  casaDaTela.lojaDaLente = lenteDaCaserita;
  const visiveis = conexoesDaLente(casaDaTela.conexoes, lenteDaCaserita, true);
  assert.deepEqual(
    visiveis.map((item) => item.publicId),
    ["ifood-cas", "99-cas"],
  );
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(QuadroDosCanais, { visiveis, aoEscolher: () => undefined }, embrulhar);
  try {
    /* Na Caserita a 99Food esta desconectada e a da Dom e de outra loja: vale o teto do iFood (100). */
    assert.equal(valorDosNomes(vista.element), t("cardapio.casa.canais.regra.nomes.passamIfood", { count: 1 }));
    /* Na Dom, a 99Food dela recebe o cardapio: corta na 50. */
    const lenteDaDom = { id: "b-dom", nome: "Dom", todas: false, cor: null };
    casaDaTela.lojaDaLente = lenteDaDom;
    await vista.render({ visiveis: conexoesDaLente(casaDaTela.conexoes, lenteDaDom, true), aoEscolher: () => undefined });
    assert.equal(valorDosNomes(vista.element), t("cardapio.casa.canais.regra.nomes.passam99", { count: 2 }));
  } finally {
    await vista.unmount();
    cliente.clear();
  }
});

/* ------------------------------ os ganchos que gravam, montados ------------------------------ */

async function preencherTrazer(sonda) {
  await act(async () => {
    sonda.atual.marcarCiente("casa", true);
    sonda.atual.marcarCiente("nome", true);
    sonda.atual.setPraca("coz");
    sonda.atual.setMotivo("Trazendo o cardapio do iFood.");
    sonda.atual.setConfirmacao("ifood-caserita");
  });
  await flush();
}

const PRACAS = [
  { id: "coz", name: "Cozinha", isActive: true },
  { id: "bar", name: "Bar", isActive: true },
  { id: "velha", name: "Velha", isActive: false },
];

test("trazer do iFood, montado: so le no gesto; manda codigo, motivo, assinatura e a praca; trava ate a resposta os produtos que muda; o 409 derruba o ritual; na troca de login nada sai", async () => {
  const { useTrazerDoIfood } = loadComponent(`${PASTA}use-trazer-do-ifood.ts`, STUBS_DA_TELA);
  casaDaTela = casaDosCanais();
  casaDaTela.data = { ...casaDaTela.data, stations: PRACAS };
  const chamadas = { previa: 0, trazer: [] };
  const respostas = [];
  apiDaTela = {
    integrationCatalogImportPreview: async () => {
      chamadas.previa += 1;
      return previaDeTrazer();
    },
    importIntegrationCatalog: async (token, publicId, corpo) => {
      exigirDentro(casaDaTela, "importIntegrationCatalog");
      chamadas.trazer.push({ token, publicId, corpo, travados: [...casaDaTela.travados].sort() });
      const falha = respostas.shift();
      if (falha) throw falha;
      return { items: [], summary: { created: 2, completed: 1, linked: 1, unchanged: 1, skipped: 0 }, claimPending: 0 };
    },
  };
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = useTrazerDoIfood({ publicId: "ifood-caserita", provedor: "ifood", papel: "publica" });
    return null;
  }
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Sonda, {}, embrulhar);
  const trazerAgora = async () => {
    let feito;
    await act(async () => {
      feito = await sonda.atual.trazer();
    });
    await flush();
    return feito;
  };
  try {
    await flush();
    assert.equal(chamadas.previa, 0, "abrir a pagina nao le o iFood");
    assert.deepEqual(
      sonda.atual.pracasLigadas.map((praca) => praca.id),
      ["coz", "bar"],
    );
    await act(async () => {
      sonda.atual.lerPlano();
    });
    await waitFor(() => sonda.atual.previa !== null, "o plano de trazer nao chegou");
    assert.equal(chamadas.previa, 1);
    assert.equal(sonda.atual.ritual.pedePraca, true, "cria produto e ha praca ligada: a praca e obrigatoria");
    assert.deepEqual(sonda.atual.ritual.faltas, ["riscos", "praca", "motivo", "codigo"]);
    await preencherTrazer(sonda);
    assert.equal(sonda.atual.ritual.podeTrazer, true);

    trocaPendente = true;
    assert.equal(await trazerAgora(), false);
    trocaPendente = false;
    assert.deepEqual([chamadas.trazer.length, casaDaTela.travas.length, casaDaTela.acompanhados], [0, 0, 0], "na troca de login nada sai nem trava");

    assert.equal(await trazerAgora(), true);
    assert.deepEqual(chamadas.trazer, [
      {
        token: "tk",
        publicId: "ifood-caserita",
        corpo: { confirm: "ifood-caserita", reason: "Trazendo o cardapio do iFood.", planFingerprint: HEX, kitchenStationId: "coz" },
        travados: ["p5", "p8"],
      },
    ]);
    assert.deepEqual(casaDaTela.travas, [
      [["p5", "p8"], true],
      [["p5", "p8"], false],
    ]);
    assert.equal(casaDaTela.travados.size, 0);
    assert.equal(casaDaTela.acompanhados, 1, "trazer passa pela casa (o selo e a saida esperam)");
    assert.equal(sonda.atual.previa, null, "o plano descrevia o iFood antes de trazer: sai da tela");

    await act(async () => {
      sonda.atual.lerPlano();
    });
    await waitFor(() => sonda.atual.previa !== null, "o plano novo nao chegou");
    assert.equal(chamadas.previa, 2);
    await preencherTrazer(sonda);
    respostas.push(new ApiError("Conflict", 409, { code: "CATALOG_IMPORT_PLAN_CHANGED" }));
    assert.equal(await trazerAgora(), false);
    assert.equal(sonda.atual.conflito, "mudou");
    assert.equal(sonda.atual.ritual.oferecido, false, "com o plano velho, o ritual some ate ler de novo");
    assert.equal(sonda.atual.ritual.podeTrazer, false);
    assert.equal(casaDaTela.travados.size, 0, "a recusa solta o que travou");
    assert.deepEqual(casaDaTela.fora, [], "trazer saiu dentro de gravacao.acompanhar");
  } finally {
    trocaPendente = false;
    await vista.unmount();
    cliente.clear();
  }
});

test("sem confirmacao, montado: registrar manda o corpo da biblioteca com a chave do rascunho (a mesma ao repetir a recusa, outra depois de registrar); sem permissao ou na troca de login, nada sai", async () => {
  const { useSemConfirmacao } = loadComponent(`${PASTA}use-sem-confirmacao.ts`, STUBS_DA_TELA);
  const comando = {
    id: "cmd-sab-0001",
    type: "UPDATE_CATALOG_ITEM_PRICE",
    externalId: "p35",
    merchantRef: "merchant-sabor",
    executionRevision: 3,
    updatedAt: "2026-11-29T10:00:00.000Z",
    createdAt: "2026-11-29T10:00:00.000Z",
    lastError: "timeout",
    providerRef: null,
  };
  const pronto = {
    conclusao: "APPLIED",
    evidencia: "Protocolo 4471 do suporte iFood, 29/11 10:20.",
    motivo: "O preco aparece certo no app.",
    codigo: " cmd-sab-0001 ",
    finalidade: true,
  };
  const registros = [];
  const falhas = [];
  casaDaTela = casaDosCanais();
  apiDaTela = {
    catalogUncertainCommands: async () => ({ items: [comando], hasMore: false, executionRevision: 7 }),
    resolveCatalogCommand: async (_token, publicId, id, corpo, chave) => {
      exigirDentro(casaDaTela, "resolveCatalogCommand");
      registros.push({ publicId, id, corpo, chave });
      const falha = falhas.shift();
      if (falha) throw falha;
      return { outcome: corpo.outcome };
    },
  };
  const sonda = { atual: null };
  function Sonda() {
    sonda.atual = useSemConfirmacao("ifood-caserita");
    return null;
  }
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Sonda, {}, embrulhar);
  const registrar = async () => {
    let saida;
    await act(async () => {
      saida = await sonda.atual.resolver(comando, pronto);
    });
    await flush();
    return saida;
  };
  try {
    await waitFor(() => sonda.atual.itens.length === 1, "as pendencias nao chegaram");
    assert.equal(sonda.atual.revisao, 7);
    assert.equal(sonda.atual.podeResolver, true);

    trocaPendente = true;
    let saida = await registrar();
    trocaPendente = false;
    assert.deepEqual([saida.ok, saida.erro, registros.length], [false, null, 0], "na troca de login nada sai");

    falhas.push(new ApiError("x", 0, null));
    saida = await registrar();
    assert.equal(saida.ok, false);
    assert.equal(registros.length, 1);
    assert.deepEqual(registros[0].corpo, semConfirmacao.corpoDaResolucao(comando, 7, pronto));
    assert.deepEqual([registros[0].publicId, registros[0].id], ["ifood-caserita", "cmd-sab-0001"]);
    assert.ok(typeof registros[0].chave === "string" && registros[0].chave.length > 0, "com a chave de idempotencia");

    saida = await registrar();
    assert.deepEqual([saida.ok, saida.conclusao], [true, "APPLIED"]);
    assert.equal(registros[1].chave, registros[0].chave, "repetir a recusa e o mesmo pedido: a mesma chave");
    await registrar();
    assert.notEqual(registros[2].chave, registros[1].chave, "depois de registrar, outra chave");
    await act(async () => {
      sonda.atual.novaTentativa();
    });
    await flush();
    await registrar();
    assert.notEqual(registros[3].chave, registros[2].chave, "o rascunho que muda e outro pedido");
    assert.equal(casaDaTela.acompanhados, 4, "registrar passa pela casa");
    assert.deepEqual(casaDaTela.fora, [], "os quatro registros sairam dentro de gravacao.acompanhar");

    /* Sem product.manage a lista e so leitura: nada sai. */
    casaDaTela.pode = { ...PODE, editar: false };
    await vista.render({});
    assert.equal(sonda.atual.podeResolver, false);
    saida = await registrar();
    assert.equal(saida.ok, false);
    assert.equal(registros.length, 4);
  } finally {
    trocaPendente = false;
    await vista.unmount();
    cliente.clear();
  }
});

test("na troca de login, publicar e o preco do canal nao saem (o preco diz por que)", async () => {
  const { usePublicacaoIfood } = loadComponent(`${PASTA}use-publicacao-ifood.ts`, STUBS_DA_TELA);
  const { usePrecoNoCanal } = loadComponent(`${PASTA}use-preco-no-canal.ts`, STUBS_DA_TELA);
  casaDaTela = casaDosCanais();
  const servidor = servidorDePrecos();
  const publicados = [];
  apiDaTela = {
    ...servidor.api,
    integrationCatalogPreview: async () => previaDaPublicacao(),
    publishIntegrationCatalog: async (_token, _publicId, corpo) => {
      exigirDentro(casaDaTela, "publishIntegrationCatalog");
      publicados.push(corpo);
      return resultadoDaPublicacao(ITENS);
    },
  };
  const sondas = { publicar: null, preco: null };
  function Sonda() {
    sondas.publicar = usePublicacaoIfood({ publicId: "ifood-caserita", provedor: "ifood", papel: "publica" });
    sondas.preco = usePrecoNoCanal("ifood-caserita");
    return null;
  }
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Sonda, {}, embrulhar);
  try {
    await prepararRitual({
      get atual() {
        return sondas.publicar;
      },
    });
    assert.equal(sondas.publicar.ritual.podePublicar, true);
    await waitFor(() => sondas.preco.lista !== null, "os precos nao chegaram");

    trocaPendente = true;
    let feito;
    let saida;
    await act(async () => {
      feito = await sondas.publicar.publicar();
      saida = await sondas.preco.gravar("p0", null);
    });
    trocaPendente = false;
    assert.equal(feito, false);
    assert.equal(publicados.length, 0);
    assert.deepEqual(saida, { ok: false, erro: t("cardapio.casa.estado.confirmandoConta") });
    assert.deepEqual(servidor.chamadas, []);
    assert.equal(casaDaTela.acompanhados, 0);

    await act(async () => {
      feito = await sondas.publicar.publicar();
      saida = await sondas.preco.gravar("p0", null);
    });
    assert.equal(feito, true);
    assert.equal(publicados.length, 1);
    assert.equal(saida.ok, true);
    assert.deepEqual(servidor.chamadas, [["DELETE", "ifood-caserita", "p0"]]);
    assert.deepEqual(casaDaTela.fora, [], "publicar e o preco sairam dentro de gravacao.acompanhar");
  } finally {
    trocaPendente = false;
    await vista.unmount();
    cliente.clear();
  }
});

/* O relogio de mentira: o Date.now da tela e do React Query, e o setInterval da janela, que o teste dispara. */
function relogioFalso(inicio) {
  const real = { agora: Date.now, setInterval: window.setInterval, clearInterval: window.clearInterval };
  const estado = { agora: inicio, tiques: [] };
  Date.now = () => estado.agora;
  window.setInterval = (fazer, ms) => {
    estado.tiques.push({ fazer, ms, vivo: true });
    return estado.tiques.length;
  };
  window.clearInterval = (id) => {
    const tique = estado.tiques[id - 1];
    if (tique) tique.vivo = false;
  };
  return {
    estado,
    soltar() {
      Date.now = real.agora;
      window.setInterval = real.setInterval;
      window.clearInterval = real.clearInterval;
    },
  };
}

test("o plano vale 5 minutos na tela: o tique de 20 s vence o plano lido, o ritual some e nada le o iFood de novo (publicar e trazer)", async () => {
  const inicio = Date.parse("2026-11-30T12:00:00.000Z");
  const chamadas = { publicar: 0, trazer: 0 };
  casaDaTela = casaDosCanais();
  casaDaTela.data = { ...casaDaTela.data, stations: PRACAS };
  apiDaTela = {
    integrationCatalogPreview: async () => {
      chamadas.publicar += 1;
      return previaDaPublicacao();
    },
    integrationCatalogImportPreview: async () => {
      chamadas.trazer += 1;
      return previaDeTrazer();
    },
  };
  const { usePublicacaoIfood } = loadComponent(`${PASTA}use-publicacao-ifood.ts`, STUBS_DA_TELA);
  const { useTrazerDoIfood } = loadComponent(`${PASTA}use-trazer-do-ifood.ts`, STUBS_DA_TELA);
  const casos = [
    [
      "publicar",
      () => usePublicacaoIfood({ publicId: "ifood-caserita", provedor: "ifood", papel: "publica" }),
      prepararRitual,
      (sonda) => sonda.atual.ritual.podePublicar,
    ],
    [
      "trazer",
      () => useTrazerDoIfood({ publicId: "ifood-caserita", provedor: "ifood", papel: "publica" }),
      async (sonda) => {
        await act(async () => {
          sonda.atual.lerPlano();
        });
        await waitFor(() => sonda.atual.previa !== null, "o plano de trazer nao chegou");
        await preencherTrazer(sonda);
      },
      (sonda) => sonda.atual.ritual.podeTrazer,
    ],
  ];
  for (const [nome, gancho, preparar, pode] of casos) {
    const relogio = relogioFalso(inicio);
    const sonda = { atual: null };
    function Sonda() {
      sonda.atual = gancho();
      return null;
    }
    const { cliente, embrulhar } = comCliente();
    const vista = await mount(Sonda, {}, embrulhar);
    try {
      assert.equal(relogio.estado.tiques.filter((tique) => tique.vivo).length, 0, `${nome}: sem plano lido, nenhum tique`);
      await preparar(sonda);
      assert.equal(sonda.atual.vencido, false);
      assert.equal(pode(sonda), true, `${nome}: o ritual pronto`);
      const tique = relogio.estado.tiques.find((item) => item.vivo && item.ms === 20_000);
      assert.ok(tique, `${nome}: o tique de 20 s que faz o plano vencer`);
      /* Ainda dentro dos 5 minutos: vale. */
      relogio.estado.agora = inicio + 5 * 60_000;
      await act(async () => {
        tique.fazer();
      });
      assert.equal(sonda.atual.vencido, false, `${nome}: aos 5 minutos ainda vale`);
      /* 5 minutos e 20 s depois da leitura (o carimbo do plano e o mesmo relogio). */
      relogio.estado.agora = inicio + 5 * 60_000 + 20_000;
      await act(async () => {
        tique.fazer();
      });
      await flush();
      assert.equal(sonda.atual.vencido, true, `${nome}: o plano venceu`);
      assert.equal(sonda.atual.ritual.oferecido, false, `${nome}: o ritual some ate ler de novo`);
      assert.equal(pode(sonda), false);
      assert.equal(chamadas[nome], 1, `${nome}: vencer nao le o iFood de novo`);
    } finally {
      await vista.unmount();
      cliente.clear();
      relogio.soltar();
    }
  }
});

test("a pagina da conexao: aberta no celular e alargada, ganha o 'Partes' na cabeca a 1366 (a medida segue o editor de agora); a conexao que nao recebe o cardapio nao abre", async () => {
  const PaginaDaConexao = loadComponent(`${PASTA}PaginaDaConexao.tsx`, STUBS_DA_TELA).default;
  const observados = new Set();
  const temObservador = Object.hasOwn(globalThis, "ResizeObserver");
  const observadorReal = globalThis.ResizeObserver;
  /* O jsdom nao mede: o observador de mentira diz que o editor tem 658 (o palco a 1366). */
  globalThis.ResizeObserver = class {
    constructor(avisar) {
      this.avisar = avisar;
      this.alvos = [];
    }
    observe(alvo) {
      this.alvos.push(alvo);
      observados.add(this);
      this.avisar([{ contentRect: { width: 658 } }]);
    }
    disconnect() {
      observados.delete(this);
    }
  };
  const noventa = { ...umaConexao("99food-caserita", "99food", "so-pedidos"), nome: "99Food Caserita" };
  casaDaTela = casaDosCanais();
  casaDaTela.conexoes = [noventa];
  casaDaTela.lugar = { ...casaDaTela.lugar, pagina: "conexao", conexao: "99food-caserita" };
  casaDaTela.largura = "celular";
  apiDaTela = servidorDePrecos().api;
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(PaginaDaConexao, {}, embrulhar);
  const botaoDasPartes = () =>
    [...vista.element.querySelectorAll(".cda-can-cabeca button")].find((botao) => botao.getAttribute("aria-haspopup") === "menu") ?? null;
  try {
    assert.ok(vista.element.querySelector(".cdk-editor") === null, "no celular, a camada 3 sem o editor");
    assert.equal(observados.size, 0);

    casaDaTela.largura = "larga";
    await vista.render({});
    await waitFor(() => botaoDasPartes() !== null, "o editor de 658 nao ganhou o Partes na cabeca");
    assert.equal(textoDe(botaoDasPartes()), t("cardapio.casa.canais.pagina.partesBotao"));
    assert.ok(vista.element.querySelector(".cda-can-lateral") === null, "sem a lateral de 300 no editor estreito");
    assert.equal(observados.size, 1);

    /* De volta ao celular e alargada de novo: o editor que saiu e solto; o novo e medido. */
    casaDaTela.largura = "celular";
    await vista.render({});
    assert.equal(observados.size, 0, "o editor que desmontou continua observado");
    casaDaTela.largura = "larga";
    await vista.render({});
    await waitFor(() => botaoDasPartes() !== null, "o editor novo nao foi medido");
    assert.equal(observados.size, 1);
    const [observador] = observados;
    assert.ok(observador.alvos.at(-1) === vista.element.querySelector(".cdk-editor"), "mede o editor de agora");

    /* A integracao que nao recebe o cardapio, pelo endereco: a frase e o voltar, nunca as regras da 99Food. */
    casaDaTela.conexoes = [noventa, { ...umaConexao("fiscal", "outro", "so-pedidos"), nome: "Nuvem Fiscal" }];
    casaDaTela.lugar = { ...casaDaTela.lugar, conexao: "fiscal" };
    await vista.render({});
    assert.ok(vista.element.querySelector(".cdk-editor") === null);
    assert.equal(textoDe(vista.element.querySelector(".cda-can-ausente__caixa .cda-can-nota")), pt("Esta conex[a~]o n[a~]o recebe o card[a']pio."));
    assert.ok(!textoDe(vista.element).includes(t("cardapio.casa.canais.comoChega.nome", { limite: 50 })));
  } finally {
    await vista.unmount();
    cliente.clear();
    if (temObservador) globalThis.ResizeObserver = observadorReal;
    else delete globalThis.ResizeObserver;
  }
});

/* ------------------------------ o preco recusado, na casa de verdade ------------------------------ */

/* A casa de verdade no contexto do teste: a gravacao, os rascunhos e os campos saem de `useGravacaoDaCasa`. */
const ContextoDaCasaReal = React.createContext(null);
const usarCasaReal = () => React.useContext(ContextoDaCasaReal);
const CONTEXTO_REAL = { useCasa: usarCasaReal, useCasaSeHouver: usarCasaReal, useSegundaOnda: () => false, CasaProvedor: ({ children }) => children };
const ACOES_SEM_ERRO = { saving: false, errorKeys: [], hasErrors: false, clearErrors: () => undefined };
const LOTE_SEM_ERRO = { busy: null, errorKeys: [], hasErrors: false, clearErrors: () => undefined };
const PAGINA_SEM_ERRO = { saving: false, errorKeys: [], clearError: () => undefined, nameOf: () => null };
const SEM_ENTRADAS = [];
const NOMES_DA_CASA = { produtos: [PIZZA], categorias: [], pracas: [], grupos: new Map() };
const PODE_EDITAR = { editar: true };
const desfazerNada = async () => true;

test("o preco do canal recusado e falha da casa de verdade: o selo diz Nao foi salvo (nunca Alteracao nao salva), a parte Canais diz nao salvo, a falha sobrevive ao bloco e volta ao lugar, e o Tentar de novo da pergunta de saida regrava o ultimo envio ate passar", async () => {
  const gravacaoDaCasa = loadComponent("features/cardapio/casa/casa-gravacao-resumo.ts", { "../../../ui/formatters": formatadores });
  const { requestWorkspaceNavigation } = loadComponent("ui/workspace-navigation.ts");
  const BlocoCanaisDoProduto = loadComponent(`${PASTA}BlocoCanaisDoProduto.tsx`, { ...STUBS_DA_TELA, "../../casa-contexto": CONTEXTO_REAL }).default;
  const produtoAberto = loadComponent("features/cardapio/casa/areas/produto/use-produto-aberto.ts", {
    "../../casa-contexto": CONTEXTO_REAL,
    "react-i18next": i18nFalso,
    "../../../../../ui/formatters": formatadores,
    "@tanstack/react-query": { useQueryClient: () => ({ getQueryData: () => undefined }) },
    "../../../hooks/use-cardapio-data": { PRODUCTS_KEY: ["products", "menu", "all"] },
    "../../movimento/pagina-que-vira": { virarParaSair: () => Promise.resolve() },
    "../../movimento/voo": { semMovimento: () => true },
  });
  const trilho = loadComponent("features/cardapio/casa/trilho/ResumoDoTrilho.tsx", {
    "../casa-contexto": CONTEXTO_REAL,
    "react-i18next": i18nFalso,
    "../../../../design-system/v2/BrandMark": { RestaurantOsMark: () => null },
    "../../../../lib/brand-lens": { MAIN_STORE_ID: "main", useBrandLens: () => ({ brands: [], activeBrand: null }) },
    "../../cardapio-preference": { setCardapioExperience: () => undefined },
    "../casa-dados": { useConfigDaLoja: () => null },
    "./MudancasDestaVisita": { MudancasDestaVisita: () => null },
  });
  /* O acompanhar de verdade, contado: o duble do servidor confere que cada PUT saiu dentro dele. */
  const contador = { dentro: 0, fora: [] };
  const servidor = servidorDePrecos(() => contador);
  apiDaTela = servidor.api;
  const base = casaDosCanais();
  base.prontidao = { porProduto: new Map() };
  base.data = { ...base.data, allCategories: [] };
  const sonda = { casa: null, partes: null };
  function Partes() {
    sonda.partes = produtoAberto.usePartesDoProduto(PIZZA);
    return null;
  }
  function Tela({ bloco }) {
    const [tentativas] = React.useState(gravacaoDaCasa.criarTentativas);
    const raiz = React.useRef(null);
    const real = gravacaoDaCasa.useGravacaoDaCasa({
      pode: PODE_EDITAR,
      actions: ACOES_SEM_ERRO,
      catalog: ACOES_SEM_ERRO,
      bulk: LOTE_SEM_ERRO,
      pagina: PAGINA_SEM_ERRO,
      entradas: SEM_ENTRADAS,
      raiz,
      lente: null,
      tentativas,
      desfazer: desfazerNada,
      nomes: NOMES_DA_CASA,
    });
    const { acompanhar } = real.gravacao;
    const contando = React.useCallback(
      async (trabalho) => {
        contador.dentro += 1;
        try {
          return await acompanhar(trabalho);
        } finally {
          contador.dentro -= 1;
        }
      },
      [acompanhar],
    );
    const casa = React.useMemo(
      () => ({ ...base, gravacao: { ...real.gravacao, acompanhar: contando }, rascunhos: real.rascunhos, campos: real.campos }),
      [real.gravacao, real.rascunhos, real.campos, contando],
    );
    sonda.casa = casa;
    return React.createElement(
      ContextoDaCasaReal.Provider,
      { value: casa },
      React.createElement(trilho.SeloDoResumo),
      React.createElement(trilho.PerguntaDeSaida),
      React.createElement(Partes),
      bloco ? React.createElement(BlocoCanaisDoProduto, { produto: PIZZA }) : null,
    );
  }
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Tela, { bloco: true }, embrulhar);
  const chave = "canal:ifood-caserita:p0:price";
  const campo = () => vista.element.querySelector('input[data-campo="canais.preco:ifood-caserita:p0"]');
  const selo = () => textoDe(vista.element.querySelector(".cdk-savesum__t"));
  const estadoDa = (id) => sonda.partes.find((parte) => parte.id === id)?.estado ?? null;
  const recusaNoBloco = () => vista.element.querySelector(".cda-can-preco-do-canal .cda-can-recusa");
  const pergunta = () => vista.element.querySelector(".cdk-ask");
  const tentarDaSaida = () => pergunta()?.querySelector("[data-manter]") ?? null;
  let saiu = 0;
  try {
    await waitFor(() => campo() !== null && semEspacoDuro(campo().value) === "69,90", "o preco do iFood nao chegou ao bloco");
    assert.equal(selo(), t("cardapio.casa.selo.ok"));

    /* O valor digitado que o servidor recusa: a recusa no campo e a falha na casa. */
    servidor.falhas.push(new ApiError("x", 0, null));
    await input(campo(), "75,00");
    await act(async () => {
      campo().dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
    });
    await waitFor(() => sonda.casa.gravacao.falhas.includes(chave), "a recusa do preco nao virou falha da casa");
    await waitFor(() => vista.element.querySelector(".cda-can-preco-do-canal .cdf-field__error") !== null, "a recusa do valor nao apareceu no campo");
    assert.equal(textoDe(vista.element.querySelector(".cda-can-preco-do-canal .cdf-field__error > span")), pt("N[a~]o foi salvo: confira a internet."));
    assert.deepEqual(sonda.casa.gravacao.falhas, [chave]);
    assert.equal(sonda.casa.gravacao.estado, "bad");
    assert.equal(selo(), t("cardapio.casa.selo.falhou"), "o selo diz Nao foi salvo");
    assert.notEqual(selo(), t("cardapio.casa.selo.rascunho"), "nunca Alteracao nao salva");
    assert.deepEqual([...sonda.casa.rascunhos.ler().keys()], [], "a recusa nao e rascunho");
    assert.deepEqual([estadoDa("canais"), estadoDa("custo")], ["rascunho", "normal"], "a parte Canais diz nao salvo, e Custo nao");

    /* "Proximo" desmonta o bloco: a falha fica (so um envio que passa a solta). */
    await vista.render({ bloco: false });
    assert.deepEqual(sonda.casa.gravacao.falhas, [chave], "desmontar o bloco nao solta a falha");
    assert.equal(sonda.casa.gravacao.estado, "bad");
    assert.equal(estadoDa("canais"), "rascunho");
    /* O bloco monta de novo: a recusa volta ao lugar, com Tentar de novo; o valor digitado volta ao campo. */
    await vista.render({ bloco: true });
    await waitFor(() => recusaNoBloco() !== null, "a recusa nao voltou ao lugar com o bloco");
    assert.equal(textoDe(recusaNoBloco().querySelector(".cda-can-recusa__texto")), pt("N[a~]o foi salvo: confira a internet."));
    assert.ok(recusaNoBloco().querySelector(".cdf-field__retry"), "com Tentar de novo");
    assert.equal(semEspacoDuro(campo().value), "75,00", "o rascunho do campo mora na casa");

    /* Sair do Cardapio: a pergunta presa ao selo diz o nome e oferece Tentar de novo. */
    await act(async () => {
      requestWorkspaceNavigation(() => {
        saiu += 1;
      });
    });
    await waitFor(() => tentarDaSaida() !== null, "sair com a falha nao perguntou");
    assert.equal(sonda.casa.gravacao.saida.motivo, "falha");
    assert.equal(textoDe(pergunta().querySelector(".cdk-ask__pergunta")), pt("1 mudan[c,]a n[a~]o foi salva: pre[c,]o do iFood de Pizza Tradicional Grande."));
    assert.equal(textoDe(tentarDaSaida()), t("cardapio.casa.estado.tentarDeNovo"));
    assert.equal(saiu, 0);

    /* O Tentar de novo da saida que e recusado de novo: a falha fica e a pergunta volta (nunca sai calada). */
    servidor.falhas.push(new ApiError("x", 0, null));
    await click(tentarDaSaida());
    await waitFor(() => servidor.chamadas.length === 2 && tentarDaSaida() !== null, "a nova recusa nao voltou a perguntar");
    assert.equal(saiu, 0, "com a falha a vista, nao sai");
    assert.deepEqual(sonda.casa.gravacao.falhas, [chave]);

    /* De novo, e agora passa: a falha sai e a saida segue sozinha. */
    await click(tentarDaSaida());
    await waitFor(() => saiu === 1, "o envio passou e a saida nao seguiu");
    assert.deepEqual(
      servidor.chamadas,
      [
        ["PUT", "ifood-caserita", "p0", 7500],
        ["PUT", "ifood-caserita", "p0", 7500],
        ["PUT", "ifood-caserita", "p0", 7500],
      ],
      "o Tentar de novo da saida regrava o ultimo envio (o valor digitado)",
    );
    assert.deepEqual(sonda.casa.gravacao.falhas, []);
    await waitFor(() => sonda.casa.gravacao.estado === "ok", "o selo nao voltou a Tudo salvo");
    assert.equal(estadoDa("canais"), "normal");
    await waitFor(() => recusaNoBloco() === null, "a recusa nao saiu do lugar");
    assert.deepEqual(contador.fora, [], "os tres PUT sairam dentro de gravacao.acompanhar");
  } finally {
    await vista.unmount();
    cliente.clear();
  }
});

test("dois envios do mesmo preco no ar: so o mais novo decide (o velho recusado depois do novo aceito nao vira falha da casa)", async () => {
  const BlocoCanaisDoProduto = loadComponent(`${PASTA}BlocoCanaisDoProduto.tsx`, STUBS_DA_TELA).default;
  casaDaTela = casaDosCanais();
  const servidor = servidorDePrecos();
  /* O PUT fica no ar ate o teste responder (na ordem que quiser). */
  const noAr = [];
  apiDaTela = {
    ...servidor.api,
    setChannelPrice: (_token, _publicId, produto, corpo) => {
      exigirDentro(casaDaTela, "setChannelPrice");
      return new Promise((resolver, recusar) => noAr.push({ produto, centavos: corpo.priceCents, resolver, recusar }));
    },
  };
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(BlocoCanaisDoProduto, { produto: PIZZA }, embrulhar);
  const campo = () => vista.element.querySelector('input[data-campo="canais.preco:ifood-caserita:p0"]');
  const escreverESair = async (texto) => {
    await input(campo(), texto);
    await act(async () => {
      campo().dispatchEvent(new window.FocusEvent("focusout", { bubbles: true }));
    });
    await flush();
  };
  try {
    await waitFor(() => campo() !== null && semEspacoDuro(campo().value) === "69,90", "o preco do iFood nao chegou ao bloco");
    await escreverESair("75,00");
    await escreverESair("76,00");
    assert.deepEqual(
      noAr.map((envio) => envio.centavos),
      [7500, 7600],
    );
    const [velho, novo] = noAr;
    await act(async () => {
      novo.resolver({ ...LISTA_DE_PRECOS.products[0], channelPriceCents: 7600, publishedPriceCents: 7600 });
    });
    await flush();
    await act(async () => {
      velho.recusar(new ApiError("x", 0, null));
    });
    await flush();
    assert.deepEqual(casaDaTela.falhasDeFora, [], "o envio velho recusado depois do novo aceito nao acende o selo");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.ok(vista.element.querySelector(".cdf-field__error") === null, "nem a recusa velha no campo");
    assert.deepEqual(casaDaTela.fora, []);
  } finally {
    await vista.unmount();
    cliente.clear();
  }
});

/* ------------------------------ sem confirmacao: a recusa e falha da casa ------------------------------ */

const COMANDO_SEM_RESPOSTA = {
  id: "cmd-1",
  type: "PAUSE_CATALOG_ITEM",
  externalId: "p0",
  merchantRef: "m",
  executionRevision: 1,
  updatedAt: "2026-11-30T12:00:00.000Z",
  createdAt: "2026-11-30T12:00:00.000Z",
  lastError: null,
  providerRef: null,
};

/*
 * A parte Sem confirmacao montada de verdade (o gancho e a tela) sobre a casa
 * da tela, com uma alteracao sem resposta. O duble de registrar confere o
 * acompanhar, guarda o pedido, espera a porta da vez (`segurar`: a resposta
 * fica no ar ate o teste abrir) e recusa com a falha da fila. `leituras` conta
 * as leituras da lista.
 */
async function montarSemConfirmacao() {
  const { SemConfirmacao } = loadComponent(`${PASTA}SemConfirmacao.tsx`, STUBS_DA_TELA);
  const { useSemConfirmacao } = loadComponent(`${PASTA}use-sem-confirmacao.ts`, STUBS_DA_TELA);
  const parte = { registros: [], falhas: [], portas: [], leituras: 0 };
  casaDaTela = casaDosCanais();
  apiDaTela = {
    catalogUncertainCommands: async () => {
      parte.leituras += 1;
      return { items: [COMANDO_SEM_RESPOSTA], hasMore: false, executionRevision: 7 };
    },
    resolveCatalogCommand: async (_token, publicId, id, corpo, chaveDoPedido) => {
      exigirDentro(casaDaTela, "resolveCatalogCommand");
      parte.registros.push({ publicId, id, corpo, chave: chaveDoPedido });
      const porta = parte.portas.shift();
      if (porta) await porta;
      const falha = parte.falhas.shift();
      if (falha) throw falha;
      return { outcome: corpo.outcome };
    },
  };
  const nada = () => undefined;
  function Parte() {
    const pendencias = useSemConfirmacao("ifood-caserita");
    return React.createElement(SemConfirmacao, { conexao: "ifood-caserita", pendencias, dourado: false, aoAbrirRegistro: nada });
  }
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Parte, {}, embrulhar);
  let desmontada = false;
  const registro = () => vista.element.querySelector(".cda-can-registro");
  const botaoComTexto = (raiz, texto) => [...(raiz?.querySelectorAll("button") ?? [])].find((botao) => textoDe(botao) === texto) ?? null;
  const naLista = () => botaoComTexto(vista.element, t("cardapio.casa.canais.semConfirmacao.registrar"));
  await waitFor(() => naLista() !== null, "a pendencia nao chegou");
  const registrarAgora = async () => {
    await click(registro().querySelector('.cda-can-acoes button[data-inv="V7.sem-confirmacao"]'));
    await flush();
  };
  return Object.assign(parte, {
    vista,
    registro,
    botaoComTexto,
    async abrir(mensagem = "a pendencia nao esta na lista") {
      await waitFor(() => naLista() !== null, mensagem);
      await click(naLista());
      assert.ok(registro(), "o registro abriu");
    },
    async preencher() {
      await click(botaoComTexto(registro(), t("cardapio.casa.canais.semConfirmacao.aplicada")));
      const [evidencia, motivo] = registro().querySelectorAll("textarea");
      await input(evidencia, "Protocolo 4471 do suporte iFood, 30/11 10:20.");
      await input(motivo, "O iFood ja mostra a pausa.");
      await input(registro().querySelector(".cda-can-codigo input"), "cmd-1");
      await click(registro().querySelector(".cda-can-finalidade input"));
    },
    registrarAgora,
    async recusaFalhou(mensagem) {
      parte.falhas.push(new ApiError("x", 0, null));
      await registrarAgora();
      await waitFor(() => registro()?.querySelector(".cda-can-recusa") !== null && casaDaTela.falhasDeFora.length === 1, mensagem);
    },
    /* A resposta do proximo registro fica no ar: o que volta abre a porta e espera a tela assentar. */
    segurar() {
      let abrirPorta = () => undefined;
      parte.portas.push(
        new Promise((pronto) => {
          abrirPorta = pronto;
        }),
      );
      return async () => {
        await act(async () => {
          abrirPorta();
        });
        await flush();
      };
    },
    async desmontar() {
      if (desmontada) return;
      desmontada = true;
      await vista.unmount();
    },
    async fechar() {
      await parte.desmontar();
      cliente.clear();
    },
  });
}

test("sem confirmacao: a recusa de registrar e falha da casa (canal:CONEXAO:comando:ID) com o tentar que registra de novo; sai no sucesso (dentro do acompanhar), ao mudar o registro, no Cancelar e ao sair da tela", async () => {
  const parte = await montarSemConfirmacao();
  const { registros, registro, botaoComTexto } = parte;
  const chave = "canal:ifood-caserita:comando:cmd-1";
  try {
    /* 1. A recusa entra na casa com o nome da pergunta de saida; o tentar dela registra de novo e solta no sucesso. */
    await parte.abrir();
    await parte.preencher();
    await parte.recusaFalhou("a recusa de registrar nao virou falha da casa");
    assert.deepEqual(
      casaDaTela.falhasDeFora.map(([chaveDaFalha, nome]) => [chaveDaFalha, nome]),
      [[chave, pt("registro de Pizza Tradicional Grande no iFood")]],
    );
    assert.deepEqual(casaDaTela.gravacao.falhas, [chave]);
    const [, , tentarDaSaida] = casaDaTela.falhasDeFora[0];
    await act(async () => {
      await tentarDaSaida();
    });
    await flush();
    assert.equal(registros.length, 2);
    assert.equal(registros[1].chave, registros[0].chave, "o tentar repete o mesmo registro (a mesma chave de idempotencia)");
    assert.deepEqual(registros[1].corpo, registros[0].corpo);
    assert.deepEqual(casaDaTela.falhasDeFora, [], "o registro que passou soltou a falha");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.deepEqual(
      casaDaTela.momentosDaFalha.filter(([oQue]) => oQue === "soltar").map(([, , dentro]) => dentro > 0),
      [true],
      "o sucesso solta a falha dentro do acompanhar (a saida que espera nunca ve nada gravando e a falha a vista no meio)",
    );
    await waitFor(() => registro() === null, "o registro nao fechou");
    assert.equal(textoDe(parte.vista.element.querySelector(".cda-can-feito")), t("cardapio.casa.canais.semConfirmacao.registrada.aplicada"));

    /* 2. Mudar o registro tira a recusa do lugar: a falha sai junto. */
    await parte.abrir("a pendencia nao voltou a lista");
    await parte.preencher();
    await parte.recusaFalhou("a segunda recusa nao virou falha da casa");
    await input(registro().querySelectorAll("textarea")[1], "O iFood ja mostra a pausa, conferido.");
    assert.ok(registro().querySelector(".cda-can-recusa") === null, "a recusa saiu do lugar");
    assert.deepEqual(casaDaTela.falhasDeFora, [], "mudar o registro solta a falha");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);

    /* 3. Cancelar solta. */
    await parte.recusaFalhou("a terceira recusa nao virou falha da casa");
    await click(botaoComTexto(registro(), t("cardapio.casa.canais.semConfirmacao.cancelar")));
    assert.ok(registro() === null);
    assert.deepEqual(casaDaTela.falhasDeFora, [], "Cancelar solta a falha");

    /* 4. Sair da tela solta (o registro aberto mora so nela). */
    await parte.abrir();
    await parte.preencher();
    await parte.recusaFalhou("a quarta recusa nao virou falha da casa");
    await parte.desmontar();
    assert.deepEqual(casaDaTela.falhasDeFora, [], "sair da tela solta a falha");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.equal(registros.length, 5);
    const registrosDaFalha = casaDaTela.momentosDaFalha.filter(([oQue]) => oQue === "registrar");
    assert.equal(registrosDaFalha.length, 4, "cada recusa entrou na casa");
    assert.ok(
      registrosDaFalha.every(([, , dentro]) => dentro > 0),
      "a recusa entra na casa dentro do acompanhar (a saida que espera nunca ve nada gravando e nada falho no meio)",
    );
    assert.deepEqual(casaDaTela.fora, [], "os cinco registros sairam dentro de gravacao.acompanhar");
  } finally {
    await parte.fechar();
  }
});

test("sem confirmacao: a resposta que chega depois do Cancelar ou de sair da tela nada faz (a recusa nao entra na casa; o sucesso nao fecha o registro aberto depois)", async () => {
  const parte = await montarSemConfirmacao();
  const { registros, registro, botaoComTexto } = parte;
  const cancelar = () => botaoComTexto(registro(), t("cardapio.casa.canais.semConfirmacao.cancelar"));
  try {
    /* 1. Registrar, Cancelar com a resposta no ar, e a recusa chega depois: nada entra na casa. */
    await parte.abrir();
    await parte.preencher();
    let responder = parte.segurar();
    parte.falhas.push(new ApiError("x", 0, null));
    await parte.registrarAgora();
    assert.equal(registros.length, 1, "o registro saiu e ficou no ar");
    await click(cancelar());
    assert.ok(registro() === null, "o Cancelar fecha o registro com a resposta no ar");
    await responder();
    assert.deepEqual(casaDaTela.falhasDeFora, [], "a recusa que chega depois do Cancelar nao entra na casa");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.deepEqual(casaDaTela.momentosDaFalha, [], "nada registrou nem soltou");

    /* 2. O sucesso que chega depois do Cancelar nao fecha o registro aberto de novo (nem diz "Registrada" por cima dele). */
    await parte.abrir("a pendencia nao voltou a lista depois do Cancelar");
    await parte.preencher();
    responder = parte.segurar();
    await parte.registrarAgora();
    await click(cancelar());
    assert.ok(registro() === null);
    await parte.abrir("a pendencia nao voltou a lista depois do segundo Cancelar");
    await responder();
    assert.equal(registros.length, 2);
    assert.ok(registro() !== null, "o registro aberto depois do Cancelar continua aberto");
    assert.ok(parte.vista.element.querySelector(".cda-can-feito") === null, "e o Registrada do registro cancelado nao aparece");

    /* 3. Sair da tela com a resposta no ar, e a recusa chega depois: nada entra na casa. */
    await parte.preencher();
    responder = parte.segurar();
    parte.falhas.push(new ApiError("x", 0, null));
    await parte.registrarAgora();
    await parte.desmontar();
    await responder();
    assert.equal(registros.length, 3);
    assert.deepEqual(casaDaTela.falhasDeFora, [], "a recusa que chega depois de sair da tela nao entra na casa");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.deepEqual(casaDaTela.momentosDaFalha, [], "nada registrou nem soltou");
    assert.deepEqual(casaDaTela.fora, [], "os tres registros sairam dentro de gravacao.acompanhar");
  } finally {
    await parte.fechar();
  }
});

test("sem confirmacao: o 409 e a confirmacao de identidade nao sao falha da casa (o rascunho ja nao vale, ou falta o gesto da pessoa); o Tentar de novo do 409 le de novo e fecha, sem reenviar", async () => {
  const parte = await montarSemConfirmacao();
  const { registros, registro, botaoComTexto } = parte;
  const textoDaRecusa = () => textoDe(registro()?.querySelector(".cda-can-recusa__texto"));
  try {
    /* 1. A identidade vencida: o aviso no lugar, o registro continua aberto, e nada entra na casa. */
    await parte.abrir();
    await parte.preencher();
    parte.falhas.push(new ApiError("Forbidden", 403, { code: "MFA_STEP_UP_REQUIRED" }));
    await parte.registrarAgora();
    await waitFor(() => (registro()?.querySelector(".cda-can-aviso") ?? null) !== null, "o aviso da identidade nao apareceu");
    assert.equal(textoDe(registro().querySelector(".cda-can-aviso")), t("cardapio.casa.canais.semConfirmacao.confirmeQueEVoce"));
    assert.ok(registro().querySelector(".cda-can-recusa") === null, "a identidade nao e recusa");
    assert.deepEqual(casaDaTela.falhasDeFora, [], "a identidade nao e falha da casa");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);

    /* 2. A recusa e falha; o 409 que vem depois dela a solta (o rascunho ja nao vale) e nao entra no lugar dela. */
    await parte.recusaFalhou("a recusa nao virou falha da casa");
    parte.falhas.push(new ApiError("Conflict", 409, null));
    await parte.registrarAgora();
    await waitFor(() => textoDaRecusa() === t("cardapio.casa.canais.semConfirmacao.mudou"), "o 409 nao disse que a alteracao mudou");
    assert.deepEqual(casaDaTela.falhasDeFora, [], "o 409 nao e falha da casa e solta a recusa de antes");
    assert.deepEqual(casaDaTela.gravacao.falhas, []);
    assert.deepEqual(
      casaDaTela.momentosDaFalha.map(([oQue]) => oQue),
      ["registrar", "soltar"],
      "so a recusa entrou na casa",
    );

    /* 3. O Tentar de novo do 409 le de novo e fecha o registro: nada sai. */
    const leiturasAntes = parte.leituras;
    const enviados = registros.length;
    await click(botaoComTexto(registro().querySelector(".cda-can-recusa"), t("cardapio.casa.comum.tentarDeNovo")));
    await waitFor(() => registro() === null && parte.leituras > leiturasAntes, "o Tentar de novo do 409 nao leu de novo nem fechou o registro");
    assert.equal(registros.length, enviados, "nada foi reenviado");
    assert.deepEqual(casaDaTela.falhasDeFora, []);
    assert.deepEqual(casaDaTela.fora, [], "os tres registros sairam dentro de gravacao.acompanhar");
  } finally {
    await parte.fechar();
  }
});

/* ------------------------------ a praca dos produtos novos tem nome ------------------------------ */

test("trazer do iFood: a praca dos produtos novos e lista fechada nomeada pelo rotulo e pelo valor (aria-labelledby), como Categoria e os codigos fiscais", async () => {
  const { TrazerDoIfood } = loadComponent(`${PASTA}TrazerDoIfood.tsx`, STUBS_DA_TELA);
  casaDaTela = casaDosCanais();
  const nada = () => undefined;
  const trazer = (praca) => ({
    aberto: true,
    lendo: false,
    erroDaLeitura: null,
    lidoEm: 1,
    vencido: false,
    confirmacao: "",
    setConfirmacao: nada,
    motivo: "",
    setMotivo: nada,
    marcarCiente: nada,
    erro: null,
    conflito: null,
    resultado: null,
    lerPlano: nada,
    previa: previaDeTrazer(),
    cientes: { casa: false, nome: false },
    praca,
    setPraca: nada,
    pracasLigadas: [
      { id: "coz", name: "Cozinha" },
      { id: "bar", name: "Bar" },
    ],
    trazendo: false,
    suportado: true,
    ritual: { oferecido: true, conexaoImpede: [], pedePraca: true, podeTrazer: false, faltas: ["praca"] },
    trazer: async () => false,
  });
  const props = (praca) => ({ conexao: CONEXAO_IFOOD, nome: "iFood da Caserita", trazer: trazer(praca), dourado: false, aoLer: nada });
  const vista = await mount(TrazerDoIfood, props(""));
  try {
    const botao = () => vista.element.querySelector('[data-campo="canais.trazer.praca"] button[aria-haspopup="menu"]');
    const idsDe = (no) => (no.getAttribute("aria-labelledby") ?? "").split(/\s+/).filter(Boolean);
    const nomeDe = (no) => idsDe(no).map((id) => textoDe(document.getElementById(id))).join(" ");
    assert.ok(botao(), "a lista fechada da praca");
    const ids = idsDe(botao());
    assert.equal(ids.length, 2, "nomeada pelo rotulo e pelo proprio texto");
    assert.ok(ids.every((id) => document.getElementById(id) !== null), "todo id do nome existe");
    assert.equal(ids[1], botao().id, "o segundo id e o do proprio botao");
    const rotulo = document.getElementById(ids[0]);
    assert.ok(rotulo.closest(".cdf-field__top") !== null, "o primeiro id e o do rotulo a vista");
    assert.equal(textoDe(rotulo), pt("Pra[c,]a dos produtos novos"));
    assert.equal(nomeDe(botao()), pt("Pra[c,]a dos produtos novos Escolher a pra[c,]a"));
    await vista.render(props("coz"));
    assert.equal(nomeDe(botao()), pt("Pra[c,]a dos produtos novos Cozinha"), "o leitor ouve a praca escolhida");
  } finally {
    await vista.unmount();
  }
});

/* ------------------------------ o cartao dos nomes promete o que a lista mostra ------------------------------ */

test("o cartao 'Nomes que nao cabem' promete o que a lista de Produtos mostra: numa marca, os do cardapio sem categoria contam (o universo de produtosDaLente)", async () => {
  const { QuadroDosCanais } = loadComponent(`${PASTA}CartoesDosCanais.tsx`, STUBS_DA_TELA);
  const { useListaDeProdutos } = loadComponent("features/cardapio/casa/areas/produtos/use-produtos.ts", STUBS_DA_TELA);
  const PAINEL_VAZIO = { venda: null, falta: null, foto: null, tipo: null, praca: null, categoria: null, escolhas: null, nomeLongo: false, marca: null };
  /* Nomes de 100 letras ou mais so em ASCII: a regra do limite e a mesma nos dois lados; aqui conta o universo. */
  const longo = (id, extra = {}) => ({
    ...PIZZA,
    id,
    name: `Combo ${id} ${"x".repeat(100)}`,
    type: "FOOD",
    priceCents: 3990,
    kitchenStationId: null,
    createdAt: "2026-11-01T12:00:00.000Z",
    categoryId: "c-dom",
    category: { id: "c-dom", name: "Combos", isActive: true, brands: [{ id: "b-dom" }], mainStoreHidden: true },
    ...extra,
  });
  const daMarca = longo("a");
  const semCategoria = longo("b", { categoryId: null, category: null });
  const foraDoCardapio = longo("c", { categoryId: null, category: null, isActive: false });
  const deOutraLoja = longo("d", { categoryId: "c-sab", category: { id: "c-sab", name: "Lanches", isActive: true, brands: [{ id: "b-sab" }], mainStoreHidden: true } });
  const curto = { ...longo("e"), name: "Kuat 2 litros" };
  casaDaTela = casaDosCanais();
  casaDaTela.data = {
    ...casaDaTela.data,
    products: [daMarca, curto],
    allProducts: [daMarca, semCategoria, foraDoCardapio, deOutraLoja, curto],
    categories: [],
    allCategories: [],
    views: new Map(),
    stations: [],
    lens: {
      enabled: true,
      brands: [
        { id: "b-dom", name: "Dom" },
        { id: "b-sab", name: "Sabor" },
      ],
      activeBrandId: "b-dom",
    },
  };
  casaDaTela.conexoes = [umaConexao("ifood-dom", "ifood", "publica", "b-dom")];
  casaDaTela.lojaDaLente = { id: "b-dom", nome: "Dom", todas: false, cor: null };
  casaDaTela.lugar = { ...casaDaTela.lugar, area: "produtos", filtro: "nome-longo" };
  casaDaTela.prontidao = { porProduto: new Map() };
  casaDaTela.vitrine = { categorias: [] };
  apiDaTela = servidorDePrecos().api;
  const sonda = { lista: null };
  function Lista() {
    sonda.lista = useListaDeProdutos("", PAINEL_VAZIO);
    return null;
  }
  function Tela() {
    return React.createElement(
      React.Fragment,
      null,
      React.createElement(QuadroDosCanais, { visiveis: casaDaTela.conexoes, aoEscolher: () => undefined }),
      React.createElement(Lista),
    );
  }
  const cartaoDosNomes = (raiz) =>
    [...raiz.querySelectorAll("article.cdk-card")].find((item) => textoDe(item.querySelector(".cdk-card__open")) === t("cardapio.casa.canais.regra.nomes.titulo")) ?? null;
  /* O toque no quadro guarda o controle tocado (`instanceof Element`): o harness nao poe o Element no global. */
  const tinhaElement = Object.hasOwn(globalThis, "Element");
  if (!tinhaElement) globalThis.Element = window.Element;
  const { cliente, embrulhar } = comCliente();
  const vista = await mount(Tela, {}, embrulhar);
  try {
    const mostrados = sonda.lista.visiveis.map((fato) => fato.produto.id).sort();
    assert.deepEqual(mostrados, ["a", "b"], "a lista de Produtos com o nome longo, na marca: o da marca e o do cardapio sem categoria");
    const cartao = cartaoDosNomes(vista.element);
    assert.ok(cartao, "o cartao dos nomes");
    assert.equal(textoDe(cartao.querySelector(".cdk-card__val")), t("cardapio.casa.canais.regra.nomes.passamIfood", { count: mostrados.length }), "o cartao promete o mesmo numero");
    assert.equal(textoDe(cartao.querySelector(".cdk-card__go")), t("cardapio.casa.canais.regra.verCartao", { count: mostrados.length }), "o Ver os 2 do cartao");
    await click(cartao.querySelector(".cdk-card__open"));
    assert.deepEqual(casaDaTela.idas.at(-1).destino, { area: "produtos", filtro: "nome-longo" }, "e leva a lista que mostra os mesmos");
  } finally {
    await vista.unmount();
    cliente.clear();
    if (!tinhaElement) delete globalThis.Element;
  }
});

/* ------------------------------ a nota e prosa ------------------------------ */

test("a nota e prosa: as notas de Sem confirmacao (a 360 uma tem 2 linhas e a outra 1) tem a altura do proprio texto (data-simetria='propria', a regra de __simetria)", async () => {
  const { SemConfirmacao } = loadComponent(`${PASTA}SemConfirmacao.tsx`, STUBS_DA_TELA);
  casaDaTela = casaDosCanais();
  const nada = () => undefined;
  const pendencias = {
    podeLer: true,
    podeResolver: true,
    itens: [],
    revisao: 7,
    pagina: 1,
    temMais: false,
    lendo: false,
    falhou: false,
    erroDaLeitura: null,
    setPagina: nada,
    reler: nada,
    novaTentativa: nada,
    resolver: async () => ({ ok: false, erro: null }),
  };
  const vista = await mount(SemConfirmacao, { conexao: "ifood-caserita", pendencias, dourado: false, aoAbrirRegistro: nada });
  try {
    const notas = [...vista.element.querySelectorAll(".cda-can-pendencias > .cda-can-nota")];
    assert.equal(notas.length, 3, "a nota da parte, a do vazio e a do diario");
    assert.deepEqual(
      notas.map((nota) => nota.getAttribute("data-simetria")),
      ["propria", "propria", "propria"],
      "nenhuma nota entra na comparacao de alturas com as irmas",
    );
  } finally {
    await vista.unmount();
  }
});
