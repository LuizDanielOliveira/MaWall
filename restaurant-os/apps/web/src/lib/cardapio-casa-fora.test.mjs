import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { registerTsxHooks } from "./testing/mount-tsx.mjs";

/**
 * OS ATALHOS PARA OUTRAS TELAS (pacote P9a; conceito 4.10 "EM OUTRAS TELAS",
 * 3.1 e as linhas de onda "fora" da conceito 8; plano 3, P9a, e o risco R11:
 * o atalho so chega a secao, por isso o texto diz o caminho).
 *
 * O teste de rota de cada atalho de `casa/casa-fora.ts`: o endereco que ele
 * escreve abre uma secao que existe no painel, e a que ele diz:
 *   - o endereco e lido pela leitura de rota do painel
 *     (`parseDashboardRoute`, a mesma do roteador) e da a secao do atalho;
 *   - o painel monta a secao (`case "<secao>"` no OperationalDashboard);
 *   - o painel das Configuracoes existe la: a Loja publica e a Nota fiscal
 *     tem regra propria no SettingsCenter, e o Estoque e um grupo de regras
 *     (settings.config.ts), o que tem o "Esgotar sozinho quando o insumo
 *     acaba" (`autoMarkProductUnavailableWithoutStock`);
 *   - em Integracoes, com a conexao conhecida, o endereco leva a aba e a aba
 *     abre: quem decide e o manifesto do provedor (`coerceIntegrationTab`
 *     com `resolveIntegrationProviderManifest`, o mesmo do
 *     IntegrationManagementCenter, que cai na Visao geral e reescreve o
 *     endereco quando a aba nao vale). No modo normal, toda aba dos atalhos
 *     abre. No modo de gestao do iFood (IFOOD_MANAGEMENT_ENABLED sem
 *     INTEGRATION_WRITES_ENABLED, OperationalDashboard) a Atividade nao abre:
 *     os dois atalhos que dependem dela ficam REGISTRADOS (Divergencias e Ver
 *     se chegou caem na Visao geral, e o caminho promete a Atividade) ate o
 *     conserto do diretor; o registro reprova se outro atalho cair e tambem
 *     quando o conserto chegar (para o registro sair). Sem a conexao, a secao;
 *   - o caminho escrito diz onde o atalho chega.
 * Casos de prova: o atalho com painel, secao ou aba que nao existe reprova, e
 * a aba que o manifesto nao deixa abrir tambem (uma regra que nunca reprovou
 * nada nao prova nada).
 * E a lista "EM OUTRAS TELAS": os 14 da conceito, na ordem, com o texto exato.
 * Arquivo so em ASCII (catraca de i18n): a frase acentuada exata e montada
 * por codigo (`pt`).
 */
registerTsxHooks();

const src = fileURLToPath(new URL("..", import.meta.url));
const fora = await import("../features/cardapio/casa/casa-fora.ts");
const rota = await import("./dashboard-route.js");
const manifesto = await import("../components/integrations/integration-hub-manifest.ts");
const { settingGroups } = await import("../components/settings/settings.config.ts");
const ptCardapio = (await import("../i18n/locales/parts/pt-BR.cardapio.ts")).default;
const enCardapio = (await import("../i18n/locales/parts/en-US.cardapio.ts")).default;

const semComentarios = (codigo) => codigo.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:"'`\\])\/\/[^\n]*/g, "$1");
const painel = semComentarios(readFileSync(join(src, "pages/OperationalDashboard.tsx"), "utf8"));
const configuracoes = semComentarios(readFileSync(join(src, "components/settings/SettingsCenter.tsx"), "utf8"));
const ler = (raiz, caminho) => caminho.split(".").reduce((no, parte) => (no && typeof no === "object" ? no[parte] : undefined), raiz);

/* A frase acentuada exata, montada por codigo: [a~] e o "a" com til e assim por diante. */
const LETRA = { "a~": 0xe3, "a'": 0xe1, "e'": 0xe9, "i'": 0xed, "o'": 0xf3, "u'": 0xfa, "c,": 0xe7, "o~": 0xf5, "e^": 0xea, ">": 0x203a, "<<": 0x201c, ">>": 0x201d, x: 0xd7 };
const pt = (texto) =>
  texto.replace(/\[([^\]]+)\]/g, (_tudo, codigo) => {
    assert.ok(LETRA[codigo], `codigo de letra desconhecido: ${codigo}`);
    return String.fromCharCode(LETRA[codigo]);
  });

/** O painel das Configuracoes abre: tem regra propria no SettingsCenter, ou e um grupo de regras da filial. */
function painelDasConfiguracoes(id) {
  return new RegExp(`panel === "${id}"`).test(configuracoes) || settingGroups.some((grupo) => grupo.id === id);
}

/**
 * A aba que Integracoes abre de fato na conexao do iFood (a da casa e sempre
 * do iFood: `conexaoDoAtalho`): a conta do IntegrationManagementCenter, com as
 * capacidades de sempre do iFood (sem catalogo do servidor; o do servidor
 * declara as mesmas 8, e o modo de gestao corta as duas fontes igual).
 * `gestao` e o modo de gestao do iFood.
 */
function abaQueAbre(aba, gestao) {
  return manifesto.coerceIntegrationTab(aba, manifesto.resolveIntegrationProviderManifest("ifood", [], gestao));
}

/**
 * O que impede o atalho de abrir a secao que ele diz (vazio: abre). `conexao`
 * e a da loja da lente, quando a busca conhece uma so; `gestao`, o modo de
 * gestao do iFood (muda so as abas que Integracoes deixa abrir).
 */
function errosDoAtalho(atalho, conexao = null, gestao = false) {
  const endereco = fora.enderecoDoAtalho(atalho, conexao);
  const lida = rota.parseDashboardRoute(endereco);
  if (!lida) return [`${atalho.id}: ${endereco} nao e uma rota do painel`];
  const erros = [];
  if (lida.section !== atalho.secao) erros.push(`${atalho.id}: ${endereco} abre ${lida.section}, e o atalho diz ${atalho.secao}`);
  if (!rota.DASHBOARD_SECTION_IDS.includes(lida.section)) erros.push(`${atalho.id}: a secao ${lida.section} nao existe`);
  if (!new RegExp(`case\\s+"${lida.section}"`).test(painel)) erros.push(`${atalho.id}: o painel nao monta a secao ${lida.section}`);
  if (atalho.secao === "settings") {
    if (lida.entity?.type !== "settings" || lida.entity.id !== atalho.parametro) erros.push(`${atalho.id}: ${endereco} nao chega ao painel ${atalho.parametro}`);
    else if (!painelDasConfiguracoes(atalho.parametro)) erros.push(`${atalho.id}: o painel ${atalho.parametro} nao existe nas Configuracoes`);
  }
  if (atalho.secao === "integrations" && atalho.parametro && conexao) {
    if (lida.entity?.type !== "integration" || lida.entity.id !== conexao || lida.entity.tab !== atalho.parametro) {
      erros.push(`${atalho.id}: ${endereco} nao chega a aba ${atalho.parametro} da conexao`);
    } else {
      const abre = abaQueAbre(lida.entity.tab, gestao);
      if (abre !== atalho.parametro) erros.push(`${atalho.id}: ${endereco} cai na aba ${abre}${gestao ? " no modo de gestao do iFood" : ""}, e o atalho diz ${atalho.parametro}`);
    }
  }
  return erros;
}

/* Os atalhos que, no modo de gestao do iFood, caem na Visao geral porque a
   Atividade nao abre nele (resolveIntegrationProviderManifest: store, catalog,
   reviews e settings). Registro, nao aprovacao: o conserto e do diretor (a
   casa receber a capacidade e, nesse modo, mandar a secao com o caminho
   "Integracoes > iFood", ou Integracoes liberar a Atividade nesse modo). Sai
   daqui quando o conserto chegar. */
const CAEM_NO_MODO_DE_GESTAO = ["divergencias", "verSeChegou"];

const TODOS = Object.values(fora.ATALHOS_PARA_FORA);

test("todo atalho de casa-fora.ts abre uma secao existente do painel, a que ele diz (e, no modo normal, a aba dele)", () => {
  assert.equal(TODOS.length, 20);
  const erros = TODOS.flatMap((atalho) => [...errosDoAtalho(atalho), ...errosDoAtalho(atalho, "ifood-cas")]);
  assert.deepEqual(erros, []);
  /* Cada id e a chave da tabela (o data-inv-fora e o teste leem o id). */
  for (const [chave, atalho] of Object.entries(fora.ATALHOS_PARA_FORA)) assert.equal(atalho.id, chave);
});

test("no modo de gestao do iFood a Atividade nao abre: os atalhos que dependem dela ficam registrados, nao aprovados", () => {
  const caem = TODOS.filter((atalho) => errosDoAtalho(atalho, "ifood-cas", true).length > 0).map((atalho) => atalho.id);
  assert.deepEqual(caem, CAEM_NO_MODO_DE_GESTAO, "outro atalho que cai reprova; o conserto que chega tira o atalho do registro");
  for (const id of CAEM_NO_MODO_DE_GESTAO) assert.equal(fora.ATALHOS_PARA_FORA[id].parametro, "activity", `${id}: o atalho pede a Atividade`);
  assert.equal(abaQueAbre("activity", true), "overview", "no modo de gestao, a Atividade cai na Visao geral");
  assert.equal(abaQueAbre("activity", false), "activity", "no modo normal, a Atividade abre");
  /* O caminho de Divergencias promete a Atividade: e o que o registro guarda. */
  assert.ok(ler(ptCardapio, fora.ATALHOS_PARA_FORA.divergencias.caminho).endsWith("Atividade"));
  /* Sem a conexao conhecida, o atalho vai a secao, que abre nos dois modos. */
  assert.deepEqual(TODOS.flatMap((atalho) => errosDoAtalho(atalho, null, true)), []);
});

test("caso de prova: o atalho com painel, secao ou aba que nao existe reprova", () => {
  const base = fora.ATALHOS_PARA_FORA.horario;
  assert.notDeepEqual(errosDoAtalho({ ...base, id: "x", parametro: "nao-existe" }), [], "painel das Configuracoes que nao existe");
  assert.notDeepEqual(errosDoAtalho({ ...base, id: "x", secao: "nada", parametro: null }), [], "secao que nao existe");
  assert.notDeepEqual(errosDoAtalho({ ...fora.ATALHOS_PARA_FORA.divergencias, id: "x", parametro: "nada" }, "ifood-cas"), [], "aba que nao existe");
  /* A aba que o roteador aceita e o manifesto nao deixa abrir tambem reprova (o Financeiro some no modo de gestao). */
  const financeiro = { ...fora.ATALHOS_PARA_FORA.itensRetidos, id: "x", parametro: "finance" };
  assert.deepEqual(errosDoAtalho(financeiro, "ifood-cas"), [], "no modo normal o iFood tem o Financeiro");
  assert.notDeepEqual(errosDoAtalho(financeiro, "ifood-cas", true), [], "no modo de gestao o Financeiro cai na Visao geral");
  /* O painel que existe no roteador mas nao no SettingsCenter tambem reprova. */
  assert.ok(!painelDasConfiguracoes("nao-existe"));
  assert.ok(painelDasConfiguracoes("storefront") && painelDasConfiguracoes("fiscal") && painelDasConfiguracoes("stock"));
});

test("o atalho das Configuracoes chega ao painel que tem a coisa", () => {
  const painelDe = (id) => fora.ATALHOS_PARA_FORA[id].parametro;
  for (const id of ["horario", "destaques", "jeitoDeMostrar", "cupons", "clube", "separarMarca", "destaqueDaCategoria", "pecaTambem", "verNaLoja"]) {
    assert.equal(painelDe(id), "storefront", `${id}: a Loja publica`);
  }
  for (const id of ["notaFiscal", "fiscalDaCategoria"]) assert.equal(painelDe(id), "fiscal", `${id}: a Nota fiscal`);
  assert.equal(painelDe("esgotarPorInsumo"), "stock");
  const estoque = settingGroups.find((grupo) => grupo.id === "stock");
  assert.ok(
    estoque?.rows.some((campo) => campo.key === "autoMarkProductUnavailableWithoutStock"),
    "o painel Estoque das Configuracoes tem o Esgotar sozinho quando o insumo acaba",
  );
  for (const id of ["estoque", "cardapioEstoque"]) assert.equal(fora.ATALHOS_PARA_FORA[id].secao, "inventory");
  assert.equal(fora.ATALHOS_PARA_FORA.divulgar.secao, "marketing");
  assert.deepEqual(
    ["vinculoIfood", "itensRetidos", "divergencias", "verSeChegou"].map((id) => fora.ATALHOS_PARA_FORA[id].parametro),
    ["overview", "catalog", "activity", "activity"],
  );
});

test("o caminho escrito diz onde o atalho chega (o atalho so chega a secao)", () => {
  /* Onde cada destino comeca a ser dito no caminho, em pt-BR. */
  const DITO = {
    "settings:storefront": pt("Loja p[u']blica"),
    "settings:stock": pt("Configura[c,][o~]es [>] Estoque"),
    "settings:fiscal": "Nota fiscal",
    inventory: "Estoque",
    integrations: pt("Integra[c,][o~]es"),
    marketing: pt("Divulga[c,][a~]o"),
  };
  for (const atalho of TODOS) {
    const caminho = ler(ptCardapio, atalho.caminho);
    const chave = atalho.secao === "settings" ? `settings:${atalho.parametro}` : atalho.secao;
    assert.ok(typeof caminho === "string" && caminho.includes(DITO[chave]), `${atalho.id}: o caminho "${caminho}" nao diz ${DITO[chave]}`);
    assert.ok(typeof ler(enCardapio, atalho.caminho) === "string" && typeof ler(enCardapio, atalho.rotulo) === "string", `${atalho.id}: o texto em ingles`);
  }
});

test("EM OUTRAS TELAS: os 14 atalhos da conceito, na ordem, com o texto exato", () => {
  assert.deepEqual(
    fora.ATALHOS_DA_LISTA.map((atalho) => atalho.id),
    [
      "horario",
      "destaques",
      "jeitoDeMostrar",
      "cupons",
      "clube",
      "separarMarca",
      "estoque",
      "cardapioEstoque",
      "esgotarPorInsumo",
      "notaFiscal",
      "vinculoIfood",
      "itensRetidos",
      "divergencias",
      "divulgar",
    ],
  );
  const texto = (atalho) => `${ler(ptCardapio, atalho.rotulo)} | ${ler(ptCardapio, atalho.caminho)}`;
  assert.deepEqual(fora.ATALHOS_DA_LISTA.map(texto), [
    pt("Hor[a']rio, pausa da loja, pedido m[i']nimo e frete | Configura[c,][o~]es [>] Loja p[u']blica [>] Pedidos e entrega"),
    pt("Banners, stories, [<<]Pe[c,]a tamb[e']m[>>], selo [<<]Novo[>>] e categoria em destaque | Loja p[u']blica [>] Card[a']pio na loja"),
    pt("Como o produto abre na loja (p[a']gina ou painel) | Loja p[u']blica [>] Card[a']pio na loja [>] Jeito de mostrar"),
    pt("Cupons | Loja p[u']blica [>] Clientes e promo[c,][o~]es [>] Cupons"),
    pt("Recompensa do clube | Loja p[u']blica [>] Clientes e promo[c,][o~]es [>] Clube"),
    pt("Separar o card[a']pio de uma marca | Loja p[u']blica [>] Apar[e^]ncia [>] Marcas"),
    "Insumos e estoque | Estoque",
    pt("Card[a']pio [x] estoque (sem lastro, em risco, sem ficha) | Estoque [>] Card[a']pio [x] estoque"),
    pt("Esgotar sozinho quando o insumo acaba | Configura[c,][o~]es [>] Estoque"),
    pt("C[o']digos fiscais por categoria e arquivo do contador | Configura[c,][o~]es [>] Nota fiscal"),
    pt("V[i']nculo com o iFood e c[o']digo PDV | Integra[c,][o~]es [>] iFood"),
    pt("Itens retidos do iFood | Integra[c,][o~]es [>] iFood"),
    pt("Diverg[e^]ncias com o iFood | Integra[c,][o~]es [>] iFood [>] Atividade"),
    pt("Divulgar um produto | Divulga[c,][a~]o"),
  ]);
});
