import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * AS ENTRADAS DE FORA DO CARDAPIO (conceito 3.1 e 6.5; plano P9b): o teste de
 * rota de cada uma. Para cada tela de fora que leva ao Cardapio:
 *   - o endereco abre a secao do Cardapio (`parseDashboardRoute`, a mesma
 *     leitura do roteador do painel);
 *   - a casa le o endereco no lugar prometido (`lerLugar`, a mesma leitura
 *     de `casa/casa-rota.ts` ao montar) e o reescreve na forma dela
 *     (`montarBusca`), sem perder o lugar;
 *   - a tela de fora usa ESSA entrada (o botao ou o link de hoje aponta para
 *     o lugar novo), e o texto que diz o caminho existe nos dois idiomas.
 */
registerTsxHooks();

const entradas = await import("./cardapio-entradas.ts");
const { lerLugar, montarBusca } = await import("../features/cardapio/casa/casa-rota.ts");
const { parseDashboardRoute } = await import("./dashboard-route.js");
const { onboardingDestination } = await import("../components/onboarding/onboarding-navigation.ts");

const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
const semComentarios = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");

function abre(endereco) {
  const url = new URL(endereco, "https://mawall.test");
  assert.deepEqual(parseDashboardRoute(url.pathname), { section: "menu", entity: null }, `${endereco} abre o Cardapio`);
  return { lugar: lerLugar(url.search), canonica: montarBusca(url.search, lerLugar(url.search)) };
}

test("Loja publica > Meio a meio abre Sabores", () => {
  const { lugar, canonica } = abre(entradas.enderecoDoCardapio("sabores"));
  assert.equal(lugar.area, "sabores");
  assert.equal(lugar.pagina, null);
  assert.equal(canonica, "?area=sabores");
});

test("Divulgacao > Conferir e ativar abre Produtos com o filtro fora do cardapio e os novos primeiro", () => {
  assert.equal(entradas.buscaDoCardapio("importados"), "?area=produtos&filtro=fora&ordem=novos");
  const { lugar, canonica } = abre(entradas.enderecoDoCardapio("importados"));
  assert.equal(lugar.area, "produtos");
  assert.equal(lugar.filtro, "fora");
  assert.equal(lugar.ordem, "novos");
  // Produtos e o destino padrao: a casa tira `area` do endereco e o lugar fica.
  assert.equal(canonica, "?filtro=fora&ordem=novos");
  assert.deepEqual(lerLugar(canonica), lugar);
});

test("Publicacao no iFood > preco de canal abre a pagina da conexao em Canais", () => {
  const { lugar, canonica } = abre(entradas.enderecoDaConexaoNoCardapio("conn-caserita"));
  assert.equal(lugar.area, "canais");
  assert.equal(lugar.conexao, "conn-caserita");
  assert.equal(lugar.pagina, "conexao");
  assert.equal(canonica, "?area=canais&conexao=conn-caserita");
  // O id vai codificado e volta igual.
  const estranho = "a/b c&d=e";
  assert.equal(abre(entradas.enderecoDaConexaoNoCardapio(estranho)).lugar.conexao, estranho);
});

test("Importacao do iFood > Abrir o cardapio abre Produtos; sem praca, Producao", () => {
  const produtos = abre(entradas.enderecoDoCardapio("produtos"));
  assert.equal(produtos.lugar.area, "produtos");
  assert.equal(produtos.lugar.filtro, null);
  const producao = abre(entradas.enderecoDoCardapio("producao"));
  assert.equal(producao.lugar.area, "producao");
  // A entrada de antes vai junto (o Cardapio de antes abre na aba Producao); a casa a apaga.
  assert.match(entradas.buscaDoCardapio("producao"), /(?:^\?|&)tab=production(?:&|$)/);
  assert.equal(producao.canonica, "?area=producao");
});

test("Loja publica > Marcas abre Categorias", () => {
  const { lugar, canonica } = abre(entradas.enderecoDoCardapio("categorias"));
  assert.equal(lugar.area, "categorias");
  assert.equal(canonica, "?area=categorias");
});

test("Implantacao > Catalogo abre o Inicio", () => {
  // As permissoes do teste da Implantacao (onboarding-navigation.behavior.test.mjs).
  const permissions = ["settings.manage", "settings.view", "product.view", "product.manage", "user.view", "user.manage", "table.view", "floor_map.view", "floor_map.edit"];
  const destino = onboardingDestination("catalog", { permissions }, ["menu"]).target;
  assert.ok(destino, "a Implantacao leva ao Cardapio");
  assert.equal(destino.section, "menu");
  assert.equal(destino.search, entradas.buscaDoCardapio("inicio"));
  const { lugar, canonica } = abre(`/app/menu${destino.search}`);
  assert.equal(lugar.area, "inicio");
  assert.equal(canonica, "?area=inicio");
});

test("Loja publica > aviso de praca (a entrada de antes) continua abrindo Producao", () => {
  const alerta = semComentarios(read("../components/settings/storefront/home/HeroAlerts.tsx"));
  assert.match(alerta, /href=\{`\$\{dashboardSectionPath\("menu"\)\}\?tab=production`\}/);
  assert.equal(abre("/app/menu?tab=production").lugar.area, "producao");
});

test("cada tela de fora aponta para o lugar novo", () => {
  const meio = semComentarios(read("../components/settings/StorefrontVitrineBlock.tsx"));
  const builder = meio.slice(meio.indexOf("function BuilderPart"));
  assert.match(builder, /href=\{enderecoDoCardapio\("sabores"\)\}/, "Meio a meio");
  assert.doesNotMatch(meio, /dashboardSectionPath\("menu"\)/, "Meio a meio ainda aponta o Cardapio sem lugar");

  const marcas = semComentarios(read("../components/settings/storefront/panels/MarcasPanel.tsx"));
  assert.match(marcas, /href=\{enderecoDoCardapio\("categorias"\)\}/, "Marcas");
  assert.match(marcas, /t\("storefrontV5\.ops\.marcas\.categoriesLink"\)/);

  const importacao = semComentarios(read("../components/integrations/CatalogImportPanel.tsx"));
  const risco1 = importacao.slice(importacao.indexOf("import.housePrice.body"), importacao.indexOf("import.housePrice.acknowledge"));
  assert.match(risco1, /href=\{enderecoDoCardapio\("produtos"\)\}/, "Importacao do iFood > Abrir o cardapio");
  const semPraca = importacao.slice(importacao.indexOf("import.station.noneTitle"));
  assert.match(semPraca.slice(0, 600), /href=\{enderecoDoCardapio\("producao"\)\}/, "Importacao do iFood > sem praca");
  assert.match(semPraca.slice(0, 600), /t\("integrations\.center\.import\.station\.openProduction"\)/);
  assert.doesNotMatch(importacao, /dashboardSectionPath\("menu"\)/);

  const publicacao = semComentarios(read("../components/integrations/CatalogPublicationPanel.tsx"));
  assert.match(publicacao, /href=\{enderecoDaConexaoNoCardapio\(connection\.publicId\)\}/, "Publicacao > preco de canal");
  assert.doesNotMatch(publicacao, /dashboardSectionPath\("menu"\)/);

  const painel = semComentarios(read("../pages/OperationalDashboard.tsx"));
  const divulgacao = /onReviewMenu=\{visibleSections\.includes\("menu"\) \? \(\) => navigateDashboard\("menu", \{ search: "([^"]+)" \}\) : undefined\}/.exec(painel);
  assert.ok(divulgacao, "Divulgacao > Conferir e ativar leva ao Cardapio com a busca");
  assert.equal(divulgacao[1], entradas.buscaDoCardapio("importados"), "Divulgacao > Conferir e ativar");
  assert.match(painel, /navigateDashboard\(destination\.target\.section, \{ settingsPanel: destination\.target\.panel, search: destination\.target\.search \}\)/, "Implantacao");
  // O painel (e a Implantacao, que ele importa de forma estatica) escrevem a busca: o modulo das
  // entradas nao entra no fecho de toda rota (o portao de bytes conta cada resposta).
  assert.doesNotMatch(painel, /from "\.\.\/lib\/cardapio-entradas"/);
  assert.doesNotMatch(semComentarios(read("../components/onboarding/onboarding-navigation.ts")), /cardapio-entradas/);
  // A busca vai para o endereco junto com o caminho da secao, que a tela le ao montar.
  assert.match(painel, /window\.history\[method\]\(\{ restaurantOsDashboard: true \}, "", `\$\{nextPath\}\$\{options\.search \?\? ""\}`\)/);
  // O Cardapio nao fica guardado ao sair (`section-keep-alive.js`): toda visita monta a casa e le o endereco.
  assert.doesNotMatch(read("./section-keep-alive.js").match(/KEEP_ALIVE_SECTIONS = Object\.freeze\(\[[^\]]*\]/)[0], /"menu"/);
});

test("os textos que dizem o caminho, nos dois idiomas", async () => {
  const ops = {
    "pt-BR": (await import("../i18n/locales/parts/storefront-v5/ops.pt-BR.ts")).default,
    "en-US": (await import("../i18n/locales/parts/storefront-v5/ops.en-US.ts")).default,
  };
  const integracoes = {
    "pt-BR": (await import("../i18n/locales/parts/pt-BR.integrations.ts")).default,
    "en-US": (await import("../i18n/locales/parts/en-US.integrations.ts")).default,
  };
  const meioDe = (catalogo) => catalogo.ops?.meio ?? catalogo.meio;
  const marcasDe = (catalogo) => catalogo.ops?.marcas ?? catalogo.marcas;
  const pracaDe = (catalogo) => catalogo.integrations.center.import.station;
  // O texto do catalogo tem acento e o separador de caminho; este arquivo e so ASCII.
  const semAcento = (texto) => texto.normalize("NFD").replace(/\p{M}/gu, "");
  const SETA = String.fromCharCode(0x203a);
  // Os 3 passos da conceito 6.5, palavra por palavra.
  const meio = meioDe(ops["pt-BR"]);
  assert.equal(semAcento(meio.step1), `No Cardapio ${SETA} Sabores, ponha o preco de cada sabor em cada tamanho.`);
  assert.equal(semAcento(meio.step2), "No produto da pizza, ligue 'Inteira ou meio a meio'.");
  assert.equal(semAcento(meio.step3), `Borda e adicionais ficam em Cardapio ${SETA} Complementos.`);
  for (const locale of ["pt-BR", "en-US"]) {
    const passos = meioDe(ops[locale]);
    const juntos = [passos.step1, passos.step2, passos.step3].join(" ");
    // O Prato nao mostra "Metades" nem "Montar meio a meio".
    assert.doesNotMatch(juntos, /Metades|Montar meio a meio|Halves|Build half and half/, locale);
    assert.ok(marcasDe(ops[locale]).categoriesLink?.trim(), `${locale} marcas.categoriesLink`);
    assert.ok(pracaDe(integracoes[locale]).openProduction?.trim(), `${locale} station.openProduction`);
  }
  const semPraca = semAcento(pracaDe(integracoes["pt-BR"]).noneBody);
  assert.ok(semPraca.endsWith(`Cadastre as pracas em Cardapio ${SETA} Producao.`), semPraca);
  assert.doesNotMatch(semPraca, /Configuracoes/);
  assert.doesNotMatch(pracaDe(integracoes["en-US"]).noneBody, /Settings/);
});
