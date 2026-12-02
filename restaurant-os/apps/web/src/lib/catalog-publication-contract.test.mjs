import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import { test } from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";
import { SECTION_ACCESS, sectionAllowsAction } from "./section-access.js";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFileSync = (alvo, opcoes) => {
  const bruto = bytesDoArquivo(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

/**
 * Contrato da tela de publicacao de cardapio.
 *
 * Esta e a unica tela do produto que ESCREVE no cardapio da loja do cliente
 * dentro do parceiro. O modo de falha que importa nao e um erro na tela: e a
 * tela funcionar e publicar a coisa errada — preco derrubado sem ninguem ver,
 * "publicado com sucesso" sobre metade do lote recusada, item antigo que o
 * operador jurava ter apagado. Nada disso tem sintoma visual: a tela fica
 * bonita e o prejuizo aparece na venda.
 *
 * Por isso o contrato le o FONTE e afirma sobre estrutura. O modulo puro
 * (`catalog-publication-ui.test.mjs`) prova a aritmetica do gate; aqui se prova
 * que a interface esta LIGADA nele, que o impacto chega aos olhos do operador
 * antes do botao, e que o texto todo vive nos dois catalogos de traducao.
 */

const read = (relativePath) =>
  readFileSync(new URL(relativePath, import.meta.url), "utf8");

const panel = read("../components/integrations/CatalogPublicationPanel.tsx");
const center = read(
  "../components/integrations/IntegrationManagementCenter.tsx",
);
const dashboard = read("../pages/OperationalDashboard.tsx");
const rules = read("./catalog-publication-ui.js");
const apiClient = read("./api.ts");
const formatters = read("../ui/formatters.ts");
const styles = read("../components/integrations/integrations.css");
const ptBr = readCatalogSource("pt-BR");
const enUs = readCatalogSource("en-US");
// As DUAS metades do contrato: este arquivo ja passou verde com o cliente
// chamando rota que nao existia e mandando corpo que o DTO recusava, porque so
// lia o fonte do cliente. Ler o servidor e o que faz o desalinhamento aparecer
// aqui, e nao no operador.
const serverController = read(
  "../../../../services/api/src/integrations/catalog-publication.controller.ts",
);
const serverService = read(
  "../../../../services/api/src/integrations/catalog-publication.service.ts",
);
// O planejador puro do servidor: e nele que vivem `ItemPlan` e
// `PublicationBlocker`, as formas que o preview devolve SEM transformacao.
// Este arquivo ja passou verde com o cliente tipando campos que o servidor
// nunca enviou (optionGroupsCount/hasImage/imageWarning) porque so lia o
// controller e o service — os tipos de item moravam aqui.
const serverPlanner = read(
  "../../../../services/api/src/integrations/catalog-publication.ts",
);

const occurrences = (source, pattern) => [...source.matchAll(pattern)].length;

/**
 * Argumentos de cada chamada de `callee`, com parenteses balanceados.
 *
 * Regex nao serve: `formatCurrency(Math.abs(deltaCents))` tem parentese dentro,
 * e um `[^)]*` cortaria no lugar errado — daria um teste que passa sem olhar o
 * argumento, que e justamente o que este arquivo nao pode ter.
 */
function callArguments(source, callee) {
  const needle = `${callee}(`;
  const args = [];
  let at = source.indexOf(needle);
  while (at !== -1) {
    let depth = 0;
    let cursor = at + needle.length - 1;
    for (; cursor < source.length; cursor += 1) {
      if (source[cursor] === "(") depth += 1;
      else if (source[cursor] === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    args.push(source.slice(at + needle.length, cursor));
    at = source.indexOf(needle, cursor);
  }
  return args;
}

/**
 * Nomes de campo do NIVEL DE TOPO de um `export type X = { ... }`.
 *
 * Existe para comparar cliente e servidor por CONJUNTO de campos: assert de
 * presenca so no fonte do cliente certifica o cliente contra ele mesmo — foi
 * assim que `imageWarning` (o servidor manda `photoWarning`) e as contagens de
 * complementos que o fio nunca carregou passaram verdes com os selos mortos.
 * O corpo e recortado por chaves balanceadas (generics como `Array<{...}>`
 * tem chave interna) e so linhas com indentacao de 2 espacos contam: campo
 * aninhado e detalhe interno, nao contrato de topo.
 */
function typeFieldNames(source, anchor) {
  const at = source.indexOf(anchor);
  assert.ok(at > -1, `nao achei ${anchor}`);
  const open = source.indexOf("{", at);
  let depth = 0;
  let end = -1;
  for (let cursor = open; cursor < source.length; cursor += 1) {
    if (source[cursor] === "{") depth += 1;
    else if (source[cursor] === "}") {
      depth -= 1;
      if (depth === 0) {
        end = cursor;
        break;
      }
    }
  }
  assert.ok(end > -1, `tipo sem fechamento: ${anchor}`);
  const names = new Set();
  for (const line of source.slice(open + 1, end).split(/\r?\n/)) {
    const field = /^ {2}([A-Za-z_]\w*)\??:/.exec(line);
    if (field) names.add(field[1]);
  }
  assert.ok(names.size > 0, `tipo sem campos: ${anchor}`);
  return names;
}

/**
 * Chaves do bloco `integrations.center.publication` de um catalogo, em caminho
 * completo, mais as duplicatas encontradas por escopo.
 *
 * O caminho completo e obrigatorio: os catalogos tem varios `title:` e `body:`
 * em blocos diferentes, e comparar por nome de folha faria `blockers.title`
 * passar por `housePrice.title`. Duplicata no mesmo objeto quebra o typecheck
 * (TS1117) — melhor cair aqui, com o caminho no erro.
 */
function publicationKeys(source, label) {
  const lines = source.split(/\r?\n/);
  const start = lines.findIndex((line) => /^ {6}publication: \{$/.test(line));
  assert.ok(
    start > -1,
    `${label} precisa ter o bloco publication indentado em integrations.center`,
  );

  // O namespace raiz e conferido percorrendo para tras: uma chave certa no
  // bloco errado aparece crua na tela, e a indentacao e o unico sinal disso.
  let root = null;
  let parent = null;
  for (let index = start - 1; index >= 0; index -= 1) {
    const line = lines[index];
    if (parent === null) {
      const parentMatch = /^ {4}([a-zA-Z]+): \{$/.exec(line);
      if (parentMatch) parent = parentMatch[1];
    }
    const rootMatch = /^ {2}([a-zA-Z]+): \{$/.exec(line);
    if (rootMatch) {
      root = rootMatch[1];
      break;
    }
  }
  assert.equal(
    root,
    "integrations",
    `${label}: publication caiu fora da raiz integrations`,
  );
  assert.equal(parent, "center", `${label}: publication caiu fora de center`);

  const stack = [];
  const keys = new Set();
  const duplicates = [];
  const seenByScope = new Map();
  const remember = (name) => {
    const scope = stack.join(".");
    const seen = seenByScope.get(scope) ?? new Set();
    if (seen.has(name)) duplicates.push(`${scope}.${name}`);
    seen.add(name);
    seenByScope.set(scope, seen);
  };

  for (let index = start; index < lines.length; index += 1) {
    const line = lines[index];
    const opening = /^(\s*)([A-Za-z_]\w*): \{$/.exec(line);
    const closing = /^\s*\},?$/.test(line);
    const leaf = /^(\s*)([A-Za-z_]\w*):/.exec(line);
    if (opening) {
      if (index === start) {
        stack.push("publication");
        continue;
      }
      remember(opening[2]);
      stack.push(opening[2]);
      continue;
    }
    if (closing) {
      stack.pop();
      if (stack.length === 0) break;
      continue;
    }
    if (leaf) {
      remember(leaf[2]);
      keys.add([...stack.slice(1), leaf[2]].join("."));
    }
  }
  return { keys, duplicates };
}

/** Chaves de publicacao citadas pelo codigo, em literal — nunca montadas. */
function referencedKeys(sources) {
  const keys = new Set();
  for (const source of sources) {
    for (const match of source.matchAll(
      /"integrations\.center\.publication\.([\w.]+)"/g,
    )) {
      keys.add(match[1]);
    }
  }
  return keys;
}

const ptKeys = publicationKeys(ptBr, "pt-BR");
const enKeys = publicationKeys(enUs, "en-US");
const referenced = referencedKeys([panel, center]);

/** i18next resolve o plural pelo sufixo; a chave base nao existe no catalogo. */
const declared = (catalog, key) =>
  catalog.has(key) ||
  (catalog.has(`${key}_one`) && catalog.has(`${key}_other`));

/**
 * Bloco de CSS do painel, sem comentario.
 *
 * Recorte pelo cabecalho da secao e nao "daqui ate o fim do arquivo": uma secao
 * nova escrita depois faria este teste reprovar por cor de outro componente.
 * Os comentarios saem porque o proprio cabecalho cita `#ea1d2c` e `#fff` em
 * prosa, e prosa nao pinta nada.
 */
const cssSection = (() => {
  const marker = styles.indexOf("   Publicacao de cardapio no parceiro.");
  assert.ok(marker > -1, "o painel precisa da sua secao no CSS de integracoes");
  // Recorte a partir da ABERTURA do comentario: comecar no meio dele deixaria o
  // cabecalho sem `/*` para casar, e a prosa (que cita `#fff` e `#ea1d2c` para
  // explicar o contraste) contaria como cor aplicada.
  const start = styles.lastIndexOf("/*", marker);
  const next = styles.indexOf("/* ====", start + 10);
  const raw = styles.slice(start, next === -1 ? styles.length : next);
  return raw.replace(/\/\*[\s\S]*?\*\//g, "");
})();

test("as rotas que o cliente chama EXISTEM no controlador do servidor", () => {
  // O 404 desta divergencia nao tem teste de runtime que o pegue: o cliente e
  // o servidor compilam separados e felizes. Extrair as rotas dos DOIS fontes
  // e compara-las e a unica rede.
  const base = /@Controller\('([\w-]+)'\)/.exec(serverController);
  assert.ok(base, "o servidor precisa declarar o prefixo do controlador");
  const serverGets = [...serverController.matchAll(/@Get\('([^']+)'\)/g)].map(
    (match) => `/${base[1]}/${match[1]}`,
  );
  const serverPosts = [...serverController.matchAll(/@Post\('([^']+)'\)/g)].map(
    (match) => `/${base[1]}/${match[1]}`,
  );

  const clientPath = (functionName) => {
    const at = apiClient.indexOf(`${functionName}(`);
    assert.ok(at > -1, `${functionName} precisa existir no cliente`);
    // Ancorar no `apiFetch<`: comentarios da funcao tambem usam crase, e o
    // primeiro literal do trecho seria prosa, nao a rota.
    const fetchAt = apiClient.indexOf("apiFetch<", at);
    assert.ok(fetchAt > -1, `${functionName} precisa chamar apiFetch`);
    const literal = /`([^`]+)`/.exec(apiClient.slice(fetchAt, fetchAt + 400));
    assert.ok(literal, `${functionName} precisa chamar uma rota literal`);
    return literal[1].replace(
      /\$\{encodeURIComponent\(publicId\)\}/g,
      ":publicId",
    );
  };

  assert.ok(
    serverGets.includes(clientPath("integrationCatalogPreview")),
    `preview aponta para ${clientPath("integrationCatalogPreview")}, e o servidor so serve ${serverGets.join(", ")}`,
  );
  assert.ok(
    serverPosts.includes(clientPath("publishIntegrationCatalog")),
    `publish aponta para ${clientPath("publishIntegrationCatalog")}, e o servidor so serve ${serverPosts.join(", ")}`,
  );
});

test("o corpo do publish satisfaz o DTO do servidor, fingerprint incluido", () => {
  // O DTO exige `planFingerprint` de 64 hex — e a terceira tranca: prova O QUE
  // o operador confirmou. Um cliente sem o campo publica NUNCA (400 em todo
  // clique), e um contrato que fixasse o corpo sem ele cimentaria o bug.
  assert.match(
    serverController,
    /@Matches\(\/\^\[a-f0-9\]\{64\}\$\/\)\s*\r?\n\s*planFingerprint!: string;/,
  );
  assert.match(
    apiClient,
    /publishIntegrationCatalog\(\s*token: string,\s*publicId: string,\s*body: \{ confirm: string; reason: string; planFingerprint: string \},\s*\)/,
  );
  // A tela envia a assinatura DO PREVIEW, nunca um valor inventado…
  assert.match(panel, /planFingerprint: plan\.data\?\.planFingerprint \?\? ""/);
  // …e o gate recusa liberar sem uma assinatura valida na mao.
  assert.match(rules, /\^\[a-f0-9\]\{64\}\$/);
  // O tipo do preview carrega o campo, senao a tela nao teria de onde tirar.
  assert.match(apiClient, /planFingerprint: string;/);
});

test("o vocabulario de outcome do cliente e IDENTICO ao do servidor", () => {
  // Um enum divergente nao quebra build nenhum: o cliente e autoconsistente e
  // o TypeScript fica mudo. O sintoma seria PUBLISHED classificado como falha
  // e rotulo vazio em cada linha do relatorio.
  const union = (source, anchor, field) => {
    const anchorAt = source.indexOf(anchor);
    assert.ok(anchorAt > -1, `nao achei ${anchor}`);
    const fieldAt = source.indexOf(field, anchorAt);
    assert.ok(fieldAt > -1, `nao achei ${field} depois de ${anchor}`);
    const end = source.indexOf(";", fieldAt);
    return [...source.slice(fieldAt, end).matchAll(/['"]([A-Z_]+)['"]/g)].map(
      (m) => m[1],
    );
  };
  const client = union(apiClient, "export type CatalogPublicationOutcome", "=");
  const server = union(
    serverService,
    "export type PublishedItemResult",
    "outcome:",
  );
  assert.ok(client.length >= 6, "uniao do cliente vazia");
  assert.deepEqual(
    [...client].sort(),
    [...new Set(server)].sort(),
    "cliente e servidor discordam sobre os outcomes possiveis",
  );
  // E o resultado que a tela le e o ANINHADO do servidor: items + summary.
  assert.match(apiClient, /items: CatalogPublicationItemResult\[\];/);
  assert.match(apiClient, /summary: \{\s*published: number;/);
  // O preview idem: o plano vem dentro de `plan`, nunca achatado.
  assert.match(apiClient, /plan: CatalogPublicationPlan;/);
});

test("preview, plano por item, blocker e resultado tem OS MESMOS campos dos dois lados", () => {
  // O `apiFetch` e um cast puro: um campo com nome divergente nao quebra
  // build, nao lanca em runtime e simplesmente fica `undefined` — o aviso de
  // foto e os selos de complemento ja morreram exatamente assim. Comparar o
  // conjunto de campos dos dois fontes e a unica rede que pega o rename.
  const pairs = [
    ["CatalogPublicationItemPlan", apiClient, "ItemPlan", serverPlanner],
    [
      "CatalogPublicationBlocker",
      apiClient,
      "PublicationBlocker",
      serverPlanner,
    ],
    [
      "CatalogPublicationItemResult",
      apiClient,
      "PublishedItemResult",
      serverService,
    ],
    [
      "CatalogPublicationPreview",
      apiClient,
      "CatalogPublicationPreview",
      serverService,
    ],
    [
      "CatalogPublicationResult",
      apiClient,
      "CatalogPublicationResult",
      serverService,
    ],
  ];
  for (const [clientName, clientSource, serverName, serverSource] of pairs) {
    assert.deepEqual(
      [...typeFieldNames(clientSource, `export type ${clientName} = {`)].sort(),
      [...typeFieldNames(serverSource, `export type ${serverName} = {`)].sort(),
      `${clientName} nao espelha ${serverName} do servidor`,
    );
  }
});

test("publicar exige confirmacao valida, e quem libera e o modulo testado", () => {
  // Um botao habilitado sem confirmacao valida transforma a escrita na loja do
  // cliente em um clique de distancia. Existe UM caminho para a mutation, e ele
  // esta desabilitado pelo gate.
  assert.equal(
    occurrences(panel, /publish\.mutate\(\)/g),
    1,
    "mais de um disparo de publicacao significa um caminho sem gate",
  );
  assert.equal(
    occurrences(panel, /disabled=/g),
    1,
    "todo controle desta tela que publica precisa passar pelo mesmo `disabled`",
  );
  assert.match(panel, /disabled=\{!canPublish\}/);

  // O gate le o estado REAL dos campos. Faltar um deles aqui e o modo de falha
  // silencioso: o botao libera antes da hora e nada na tela denuncia.
  const gate = /const canPublish = canPublishCatalog\(\{[\s\S]*?\}\);/.exec(
    panel,
  );
  assert.ok(gate, "o painel precisa delegar a decisao a canPublishCatalog");
  for (const clause of [
    /plan: data/,
    /publicId: connection\.publicId/,
    // Aparado tambem no gate: o botao e o servidor precisam ler o MESMO valor,
    // senao um espaco de copia-e-cola libera um e trava o outro.
    /confirm: confirm\.trim\(\),/,
    /\breason,/,
    /houseAcknowledged: houseAck/,
    /swingAcknowledged: swingAck/,
    /pending: publish\.isPending/,
    /expired: planUnusable/,
    /\blocked,/,
    /allowed: canPublishMenu/,
  ]) {
    assert.match(gate[0], clause, `o gate precisa considerar ${clause}`);
  }

  // O campo de confirmacao existe e diz QUAL id se espera; sem o placeholder o
  // operador digita o nome da loja e conclui que a tela esta quebrada.
  assert.match(panel, /placeholder=\{connection\.publicId\}/);
  assert.match(
    panel,
    /onChange=\{\(event\) => setConfirm\(event\.target\.value\)\}/,
  );
});

test("leitura nova apaga a confirmacao e os reconhecimentos", () => {
  // `confirm` e os checkboxes valiam para os numeros lidos. Sobrevivendo a uma
  // releitura, eles publicariam um plano que o operador nunca revisou — com a
  // tela mostrando os numeros novos e o consentimento sendo do retrato antigo.
  assert.match(
    panel,
    /useEffect\(\(\) => \{\s*setConfirm\(""\);\s*setHouseAck\(false\);\s*setSwingAck\(false\);\s*\}, \[readAt\]\);/,
    "o carimbo da leitura precisa zerar a confirmacao",
  );
  assert.match(panel, /const readAt = data \? plan\.dataUpdatedAt : 0;/);
});

test("impedimento da CONEXAO fecha o ritual e diz o motivo do servidor", () => {
  // INT-IFOOD-003. `publish` passou a consultar o kill switch (status VIVO +
  // `COMMAND_PROVIDER` na matriz de autoridade) e `preview` anuncia o mesmo
  // impedimento em `connectionBlockers`. Sem ler esse campo, a tela oferecia o
  // ritual inteiro — reconhecimentos, justificativa, confirmacao do ID — para
  // parar num botao desabilitado sem explicacao nenhuma.
  assert.match(
    panel,
    /const connectionBlockers = data\?\.connectionBlockers \?\? \[\];/,
  );
  assert.match(
    panel,
    /const connectionBlocked = planActionable && connectionBlockers\.length > 0;/,
  );
  assert.match(
    panel,
    /const ritualOffered = planActionable && connectionBlockers\.length === 0;/,
  );
  // A faixa mostra o texto DO SERVIDOR: so ele sabe se travou o status da
  // conexao ou a matriz de autoridade, e um titulo generico mandaria o
  // operador editar a politica errada.
  assert.match(
    panel,
    /\{connectionBlocked && \([\s\S]{0,320}catalog-publication__band is-locked/,
    "o impedimento de conexao precisa aparecer numa faixa",
  );
  assert.match(
    panel,
    /\{connectionBlockers\.map\(\(blocker\) => \(\s*<span key=\{blocker\}>\{blocker\}<\/span>\s*\)\)\}/,
    "o motivo vem do servidor, nao de uma frase adivinhada na tela",
  );
  // E o veredito do servidor tambem fecha o gate do modulo puro: esconder a
  // faixa nao basta se `canPublishCatalog` liberar por outro caminho.
  assert.match(rules, /if \(plan\.publishable !== true\) return false;/);
});

test("blockers fecham o gate e aparecem com o motivo", () => {
  // Um plano com blocker e um plano que o servidor recusa. Oferecer o
  // formulario ensina que confirmar nao significa nada, e a recusa chegaria
  // depois do gate — no momento em que o operador ja acredita que publicou.
  assert.match(panel, /const blockers = detail\?\.blockers \?\? \[\];/);
  assert.match(
    panel,
    /\{blockers\.length > 0 && \([\s\S]{0,220}catalog-publication__band is-blocker/,
    "o motivo precisa aparecer numa faixa de bloqueio",
  );
  // O servidor manda CODIGO; a frase nasce no catalogo. Um blocker cru na tela
  // chegaria sem traducao e sem acento — ja aconteceu. O `groupName` entra na
  // key E na frase: um produto com dois grupos obrigatorios vazios rende dois
  // blockers de mesmo code+name, e sem o grupo seriam duas linhas identicas
  // (com keys duplicadas) que nao dizem qual grupo reativar.
  assert.match(
    panel,
    /\{blockers\.map\(\(blocker\) => \(\s*<li\s*key=\{`\$\{blocker\.code\}:\$\{blocker\.name\}:\$\{blocker\.groupName \?\? ""\}`\}\s*>\s*\{t\(blockerKey\(blocker\.code\), \{\s*name: blocker\.name,\s*groupName: blocker\.groupName \?\? "",\s*length: blocker\.length \?\? 0,\s*limit: blocker\.limit \?\? 0,\s*\}\)\}/,
    "cada motivo e acionavel: listado e traduzido por codigo, com o grupo alvo",
  );
  // O mapa de codigos e TOTAL sobre o tipo do cliente; codigo sem chave viraria
  // t(undefined) na unica faixa que explica como destravar.
  for (const code of [
    "INVALID_PRICE",
    "MISSING_CATEGORY",
    "REQUIRED_GROUP_WITHOUT_OPTIONS",
  ]) {
    assert.match(
      panel,
      new RegExp(`${code}:`),
      `blockerKey precisa cobrir ${code}`,
    );
  }
  // Os quatro controles que levam a publicar somem sob a mesma condicao: os
  // dois reconhecimentos, a faixa de permissao e o formulario de confirmacao.
  // A condicao mora num NOME desde 03/09/2026: enquanto ela vivia repetida em
  // cada controle, acrescentar um termo — o impedimento de CONEXAO foi o
  // quarto — dependia de lembrar de editar as quatro copias, e uma copia
  // esquecida oferece o ritual que o servidor vai recusar.
  assert.match(
    panel,
    /const planActionable = changes && blockers\.length === 0 && !planUnusable;/,
  );
  assert.equal(
    occurrences(panel, /ritualOffered &&/g),
    4,
    "reconhecimentos, permissao e formulario precisam decidir juntos",
  );
  assert.match(
    panel,
    /\{ritualOffered && canPublishMenu && \(\s*<div className="catalog-publication__confirm">/,
  );
  // E a regra tambem vive no modulo puro: esconder o formulario nao basta se o
  // gate liberar quando alguem reintroduzir o campo em outro lugar.
  assert.match(
    rules,
    /if \(\(detail\.blockers\?\.length \?\? 0\) > 0\) return false;/,
  );
});

test("complementos e foto chegam a revisao, e o aviso de foto nao veste falha", () => {
  // O contrato do preview: cada item leva os grupos que sobem com ele
  // (`optionGroups`, a forma REAL do fio) e a foto (`imageUrl`); o resultado
  // por item pode trazer `photoWarning`, o nome do SERVIDOR. A primeira versao
  // tipou campos que o servidor nunca enviou (optionGroupsCount/optionsCount/
  // hasImage/imageWarning) e todos os selos morreram em silencio — os nomes
  // fantasmas ficam proibidos aqui para o rename nao voltar.
  assert.match(apiClient, /optionGroups: Array<\{/);
  assert.match(apiClient, /imageUrl: string \| null;/);
  assert.match(apiClient, /photoWarning: string \| null;/);
  assert.match(serverService, /photoWarning: string \| null;/);
  for (const ghost of [
    /optionGroupsCount/,
    /optionsCount/,
    /hasImage:/,
    /imageWarning:/,
  ]) {
    assert.doesNotMatch(
      apiClient,
      ghost,
      "campo fantasma que o servidor nunca envia",
    );
  }

  // O blocker REQUIRED_MODIFIER_GROUPS morreu: produto com grupo obrigatorio
  // agora PUBLICA os grupos. Mante-lo travaria exatamente o item que passou a
  // funcionar. Em seu lugar, REQUIRED_GROUP_WITHOUT_OPTIONS trava o grupo
  // obrigatorio sem opcao ativa — publicado assim, o cliente nao conseguiria
  // completar o pedido.
  assert.doesNotMatch(apiClient, /REQUIRED_MODIFIER_GROUPS/);
  assert.doesNotMatch(panel, /REQUIRED_MODIFIER_GROUPS/);
  assert.match(apiClient, /REQUIRED_GROUP_WITHOUT_OPTIONS/);
  assert.doesNotMatch(ptBr, /requiredModifiers:/);
  assert.doesNotMatch(enUs, /requiredModifiers:/);

  // O selo e DISCRETO e quem decide se ele existe e o modulo puro, via a linha
  // pronta de catalogReviewRows: regra reimplementada no JSX divergiria do
  // teste sem sintoma. Item sem grupo nao ganha ruido — e a contagem e
  // DERIVADA do array real, nunca lida de um campo pronto.
  assert.match(rules, /modifiers: itemModifierSummary\(item\),/);
  assert.match(panel, /\{modifiers !== null && \(/);
  assert.match(panel, /publication\.items\.groupsBadge/);
  assert.match(panel, /publication\.items\.optionsBadge/);
  // Foto so quando SOBE nesta publicacao: o selo afirma o que o PUT vai fazer,
  // nao o que o produto tem cadastrado — e quem decide e o modulo puro,
  // lendo `imageUrl`, o campo que o plano do servidor realmente carrega.
  assert.match(rules, /photo: itemPhotoGoesUp\(item\),/);
  assert.match(rules, /typeof item\?\.imageUrl === "string"/);
  assert.match(panel, /\{photo && \(/);
  assert.match(panel, /publication\.items\.photoBadge/);

  // Aviso de foto no resultado: o ITEM subiu, so a foto ficou de fora. Tom de
  // AVISO, nunca o vermelho de falha — pintar de danger mandaria o operador
  // reler um plano que ja esta correto. O campo lido e `photoWarning`, o do
  // fio: o apelido `imageWarning` deixou esta faixa morta uma vez.
  assert.match(panel, /\{hasImageWarning\(entry\) && \(/);
  assert.match(rules, /typeof entry\?\.photoWarning === "string"/);
  assert.match(panel, /reason: entry\.photoWarning/);
  assert.match(panel, /publication\.result\.imageWarning/);
  assert.match(
    cssSection,
    /li small\.catalog-publication__imageWarning \{\s*color: var\(--ros-warning-strong\);/,
  );
});

test("o blocker de grupo obrigatorio NOMEIA o grupo nos dois idiomas", () => {
  // O servidor manda UM blocker por grupo obrigatorio vazio, distinguidos so
  // por `groupName`. Sem o campo no tipo do cliente e na frase, um produto com
  // dois grupos vazios rendia duas linhas byte-identicas: o operador reativava
  // uma opcao e continuava vendo a MESMA mensagem, sem saber qual grupo falta.
  assert.match(serverPlanner, /groupName\?: string;/);
  assert.match(apiClient, /groupName\?: string;/);
  assert.match(ptBr, /requiredGroupEmpty:\s*"[^"]*\{\{groupName\}\}/);
  assert.match(enUs, /requiredGroupEmpty:\s*"[^"]*\{\{groupName\}\}/);
});

test("o teto de itens por publicacao avisa ANTES do botao, nao so no resultado", () => {
  // O servidor calcula `itemsOverCap` exatamente para a revisao: e o numero de
  // itens que o publish vai devolver como SKIPPED/CAP. Sem a faixa, o operador
  // confirma 300 mudancas e descobre 100 "Nao enviado" depois do clique — uma
  // surpresa que o payload do preview ja anunciava.
  assert.match(
    serverService,
    /itemsOverCap: Math\.max\(0, changing - MAX_ITEMS_PER_PUBLICATION\)/,
  );
  assert.match(apiClient, /itemsOverCap: number;/);
  assert.match(panel, /\{data\.itemsOverCap > 0 && \(/);
  assert.match(panel, /publication\.overCap\.title/);
  assert.match(panel, /publication\.overCap\.body/);
  // O limite mostrado deriva do proprio plano — um teto escrito a mao na
  // prosa mentiria nos dois idiomas no dia em que o servidor mudasse o valor.
  assert.match(
    panel,
    /data\.plan\.preview\.itemsToCreate \+\s*data\.plan\.preview\.itemsToUpdate -\s*data\.itemsOverCap/,
  );
  assert.doesNotMatch(ptBr, /teto de \d+|limite de \d+ itens/);
  assert.doesNotMatch(enUs, /capped at \d+|limit of \d+ items/);
});

test("publicar exige autoridade de cardapio, nao so acesso a tela", () => {
  // O publish do servidor exige menu.manage + product.view; a tela que nao
  // sabe disso deixa o operador percorrer o ritual inteiro (leitura ao vivo,
  // reconhecimentos, justificativa) para receber 403 no ultimo clique.
  assert.match(
    serverController,
    /@RequirePermissions\('menu\.manage', 'product\.view'\)/,
  );
  assert.match(
    dashboard,
    /canPublishMenu=\{sectionAllowsAction\(\s*"integrations",\s*"catalog-publish",\s*sectionAccessContext,\s*\)\}/,
    "quem monta o centro precisa passar a permissao real de cardapio",
  );
  const publication = SECTION_ACCESS.integrations.actions.find(
    ({ id }) => id === "catalog-publish",
  );
  assert.deepEqual(publication.allOf, [
    "settings.manage",
    "menu.manage",
    "product.view",
  ]);
  const permissions = ["settings.view", ...publication.allOf];
  for (const flag of [undefined, false, "true", true]) {
    const context = {
      permissions,
      releaseCapabilities: { INTEGRATION_WRITES_ENABLED: flag },
    };
    assert.equal(
      sectionAllowsAction("integrations", "catalog-publish", context),
      flag === true,
    );
    for (const missing of permissions) {
      assert.equal(
        sectionAllowsAction("integrations", "catalog-publish", {
          ...context,
          permissions: permissions.filter(
            (permission) => permission !== missing,
          ),
        }),
        false,
        `publicar continua exigindo ${missing}`,
      );
    }
  }
  assert.match(center, /canPublishMenu=\{canPublishMenu\}/);
  // Sem permissao a tela mostra a faixa que explica, em vez do formulario.
  assert.match(
    panel,
    /!canPublishMenu && \(\s*<div className="catalog-publication__band is-locked">/,
  );
  assert.match(panel, /publication\.permissionTitle/);
  // E o gate puro tambem recusa, para o botao nunca liberar por outro caminho.
  assert.match(rules, /\|\| !allowed\) return false;/);
});

test("o TTL da prosa e o TTL do gate sao a MESMA constante", () => {
  // "5 minutos" escrito a mao nas traducoes mentiria nos dois idiomas no dia
  // em que CATALOG_PLAN_TTL_MS mudasse — e o unico aviso que explica por que
  // os numeros da tela deixaram de valer passaria a apontar para o tempo
  // errado.
  assert.match(
    panel,
    /expiredBody",\s*\{\s*minutes: CATALOG_PLAN_TTL_MS \/ 60_000,\s*\}/,
  );
  assert.match(ptBr, /"A leitura tem mais de \{\{minutes\}\} minutos/);
  assert.match(enUs, /"The reading is over \{\{minutes\}\} minutes old/);
  assert.doesNotMatch(
    ptBr,
    /leitura tem mais de \d+ minutos/,
    "numero fixo na prosa do TTL em pt-BR",
  );
  assert.doesNotMatch(
    enUs,
    /reading is over \d+ minutes/,
    "numero fixo na prosa do TTL em en-US",
  );
});

test("plano velho e conflitos impedem repetir sem confundir incerteza com plano obsoleto", () => {
  // A leitura e AO VIVO: depois dela o preco pode ter mudado pelo portal do
  // parceiro. Reoferecer o mesmo botao sobre os mesmos numeros faz o operador
  // confirmar duas vezes a mesma ficcao.
  assert.match(
    panel,
    /const uncertainConflict =\s*publish\.error instanceof ApiError &&\s*publish\.error\.status === 409 &&\s*publish\.error\.code === "CATALOG_COMMAND_OUTCOME_UNKNOWN";/,
  );
  assert.match(
    panel,
    /const staleConflict =\s*publish\.error instanceof ApiError &&\s*publish\.error\.status === 409 &&\s*!uncertainConflict;/,
  );
  assert.match(
    panel,
    /const planUnusable = planExpired \|\| staleConflict \|\| uncertainConflict;/,
  );
  assert.match(panel, /isCatalogPlanExpired\(readAt, now\)/);
  // Faixa propria com a saida: reler. Um erro sem saida vira clique repetido.
  for (const key of [
    "expiredTitle",
    "staleTitle",
    "staleBody",
    "uncertainTitle",
    "uncertainBody",
  ]) {
    assert.match(panel, new RegExp(`publication\\.${key}`));
  }
  assert.equal(
    occurrences(panel, /onClick=\{readPlan\}/g),
    4,
    "abrir, plano vencido, conflito e incerteza resolvida precisam oferecer nova leitura",
  );
});

test("a variacao de preco e mostrada, nao so o preco final", () => {
  // Publicar vendo apenas "vai ficar R$ 32,00" e mudar preco sem perceber. A
  // linha mostra o que esta publicado hoje, o novo valor, e a diferenca com
  // sinal e direcao — em tres celulas separadas, nao em uma frase.
  for (const column of ["colPublished", "colNew", "colDelta"]) {
    assert.ok(
      occurrences(panel, new RegExp(`publication\\.items\\.${column}`, "g")) >=
        2,
      `${column} precisa existir no cabecalho E como rotulo da celula no celular`,
    );
  }
  assert.match(
    panel,
    /publishedCents === null\s*\?\s*t\(\s*"integrations\.center\.publication\.items\.absent",?\s*\)\s*:\s*formatCurrency\(publishedCents\)/,
    "item novo diz que nao existe la, em vez de mostrar R$ 0,00",
  );
  assert.match(
    panel,
    /\{deltaCents > 0 \? "\+" : "-"\}/,
    "a variacao precisa vir assinada",
  );
  assert.match(panel, /catalog-publication__delta is-\$\{direction\}/);
  assert.match(
    panel,
    /catalogReviewRows\(detail\?\.items, \{ includeUnchanged: showUnchanged \}\)/,
    "a ordem por risco vem do modulo testado, nao da ordem do servidor",
  );

  // Cor tambem carrega a direcao, e a queda — a perda que nao volta — ganha o
  // tom mais forte: `danger-strong`, porque `danger` puro reprova AA sobre o
  // ivory do subpainel (a prova numerica vive em
  // catalog-publication-contrast.test.mjs).
  assert.match(
    styles,
    /\.catalog-publication__delta\.is-down \{\s*color: var\(--ros-danger-strong\);/,
  );
  assert.match(
    styles,
    /\.catalog-publication__delta\.is-up \{\s*color: var\(--ros-warning-strong\);/,
  );
});

test("a coluna de variacao nao pode sair da tela", () => {
  // Ela e a razao de a tela existir. Em meia largura ou em scroll horizontal a
  // ultima coluna e a primeira a desaparecer — e ninguem rola uma tabela para
  // conferir o que nao sabe que existe.
  const panelAt = center.indexOf("<CatalogPublicationPanel");
  const gridAt = center.indexOf('className="integration-columns"');
  assert.ok(panelAt > -1 && gridAt > -1);
  assert.ok(
    panelAt < gridAt,
    "o painel precisa ficar fora (e antes) do grid de duas colunas",
  );
  // No celular a tabela vira cartoes: cada celula ganha o proprio rotulo em vez
  // de depender de um cabecalho que saiu de vista.
  assert.match(cssSection, /@media \(max-width: 680px\)/);
  assert.match(
    cssSection,
    /\.catalog-publication__table thead \{\s*display: none;/,
  );
  assert.match(
    cssSection,
    /\.catalog-publication__cellLabel \{\s*display: block;/,
  );
  assert.match(panel, /className="catalog-publication__cellLabel"/);
});

test("orfaos aparecem dizendo que NAO sao removidos", () => {
  // Publicar sincroniza em UM sentido. Sem a frase, o operador supoe que o item
  // antigo saiu do ar e vai caçar por que ele continua vendendo — ou pior,
  // deixa de pausar no portal do parceiro achando que a tela ja resolveu.
  assert.match(panel, /\{data\.plan\.orphans\.length > 0 && \(/);
  assert.match(panel, /publication\.orphans\.keepNotice/);
  assert.match(
    panel,
    /\{data\.plan\.orphans\.map\(\(orphan\) => \(/,
    "os orfaos precisam ser nomeados, nao contados",
  );
  // A promessa precisa estar escrita nos DOIS idiomas, nao so no comentario.
  assert.match(ptBr, /keepNotice:\s*\r?\n?\s*"Nada será apagado\./);
  assert.match(enUs, /keepNotice:\s*\r?\n?\s*"Nothing will be deleted\./);
  // E a tela nao pode ter como apagar: publicar manda confirmacao,
  // justificativa e a assinatura do plano — nada de remocao alcancavel daqui.
  // O `confirm` vai APARADO: um espaco de copia-e-cola nao pode ser a
  // diferenca entre publicar e encarar um botao cinza (aconteceu em campo:
  // dois erros de digitacao num UUID digitado a mao).
  assert.match(
    panel,
    /api\.publishIntegrationCatalog\(token, connection\.publicId, \{[\s\S]{0,300}?confirm: confirm\.trim\(\),\s*reason,\s*planFingerprint: plan\.data\?\.planFingerprint \?\? "",\s*\}\)/,
  );
  assert.doesNotMatch(panel, /"DELETE"|deleteItem|removeItem|deleteCatalog/);
});

test("o resultado pos-publicacao nao colapsa falha em sucesso", () => {
  // O `PUT` do parceiro nao e transacional em lote: o caso comum e parte subir e
  // parte ser recusada. Dizer "publicado" ali faz o operador ir vender achando
  // que o cardapio esta no ar, e descobrir pelo cliente que nao esta.
  assert.match(
    panel,
    /const failed = result\.items\.filter\(\s*\(entry\) =>\s*isFailedPublicationOutcome\(entry\.outcome\) &&\s*entry\.outcome !== "UNKNOWN" &&\s*entry\.outcome !== "QUEUED" &&\s*entry\.outcome !== "PARTIAL",\s*\);/,
    "a nocao de falha vem do modulo testado, sobre result.items do servidor",
  );
  // O veredito vem da lista contada aqui, nao do numero que o servidor mandou:
  // um resumo dessincronizado com um item SKIPPED na lista nao pode virar
  // "tudo certo".
  assert.match(
    panel,
    /failed\.length === 0\s*\?\s*t\("integrations\.center\.publication\.result\.allOk"\)\s*:\s*t\("integrations\.center\.publication\.result\.hasFailures"\)/,
  );
  assert.match(
    panel,
    /failed\.length > 0 \|\| hasUnconfirmed \|\| queued\.length > 0 \|\| partial\.length > 0\s*\? "is-partial"\s*: "is-ok"/,
  );
  assert.match(panel, /entry\.outcome !== "UNKNOWN"/);
  assert.match(panel, /entry\.outcome === "UNKNOWN"/);
  assert.match(panel, /entry\.outcome === "QUEUED"/);
  assert.match(panel, /entry\.outcome === "PARTIAL"/);
  assert.match(panel, /publication\.result\.hasQueued/);
  assert.match(panel, /entry\.outcome === "UNCONFIRMED"/);
  assert.match(panel, /publication\.result\.hasUnconfirmed/);
  for (const source of [ptBr, enUs]) {
    assert.doesNotMatch(
      source,
      /Os itens com falha continuam com o valor antigo|Failed items keep their old value/,
    );
    assert.doesNotMatch(
      source,
      /O item subiu, mas a foto não|The item went up, but the photo did not/,
    );
  }
  // Item por item, com o motivo do parceiro — que e a unica pista acionavel.
  assert.match(panel, /\{result\.items\.map\(\(entry\) => \(/);
  // A recusa definitiva chega CLASSIFICADA (outcomeKey) e e traduzida; sem
  // classe, o detalhe/erro cru do parceiro continua sendo mostrado — nunca
  // uma falha muda.
  assert.match(
    panel,
    /isFailedPublicationOutcome\(entry\.outcome\) &&\s*entry\.outcome !== "QUEUED" && \(\s*<small>[\s\S]*?\{entry\.outcomeKey\s*\? t\(rejectionKey\(entry\.outcomeKey\)\)\s*: \(entry\.detail \?\?\s*entry\.error \?\?/,
    "falha sem motivo visivel e falha que ninguem conserta",
  );
  assert.match(
    panel,
    /entry\.outcomeKey && entry\.detail && \(/,
    "a classe traduzida nao pode esconder o detalhe do parceiro (e nele que esta o campo a corrigir)",
  );
  assert.match(panel, /publication\.result\.noReason/);
  // Vocabulario do SERVIDOR: publicado e PUBLISHED, e UNCHANGED nao e falha.
  assert.match(rules, /return outcome === "PUBLISHED";/);
  assert.match(
    rules,
    /return outcome !== "PUBLISHED" && outcome !== "UNCHANGED";/,
  );
  // `requiresReview` do servidor chega ao operador: e o aviso de que a loja
  // virou a unica verdade e o preview precisa ser relido.
  assert.match(panel, /result\.requiresReview && \(/);
  assert.match(panel, /publication\.result\.requiresReview/);
  // O mapa de rotulos cobre TODO o vocabulario; chave faltando viraria
  // t(undefined) — rotulo vazio na linha que mais importa.
  for (const outcome of [
    "PUBLISHED",
    "UNCHANGED",
    "QUEUED",
    "PARTIAL",
    "REJECTED",
    "RETRYABLE",
    "UNKNOWN",
    "SKIPPED",
  ]) {
    assert.match(
      panel,
      new RegExp(
        `${outcome}: "integrations\\.center\\.publication\\.result\\.outcome\\.`,
      ),
      `outcomeKey precisa cobrir ${outcome}`,
    );
  }
});

test("falha nao veste a cor de sucesso", () => {
  // O trilho colorido e lido antes do texto. Um SKIPPED em verde ja contou a
  // mentira, mesmo com a palavra certa escrita ao lado. As classes espelham o
  // vocabulario do SERVIDOR: uma classe orfa cai no trilho neutro e a falha
  // perde a cor antes de perder a palavra.
  assert.match(
    cssSection,
    /\.catalog-publication__result li\.is-published \{\s*border-left-color: var\(--ros-success\);/,
  );
  assert.match(
    cssSection,
    /li\.is-retryable,\s*\.catalog-publication__result li\.is-unknown,\s*\.catalog-publication__result li\.is-skipped \{\s*border-left-color: var\(--ros-warning\);/,
    "temporario, sem confirmacao e nao enviado nao sao sucesso",
  );
  assert.match(
    cssSection,
    /li\.is-rejected \{\s*border-left-color: var\(--ros-danger\);/,
  );
  assert.match(
    panel,
    /className=\{`is-\$\{entry\.outcome\.toLowerCase\(\)\}`\}/,
  );
});

test("nenhum texto de interface nasce dentro do componente", () => {
  // Texto escrito no JSX nunca chega ao en-US: a tela fica bilingue pela
  // metade, e a metade que sobra em portugues e justamente a que avisa risco.
  const jsx = panel
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
  // O no de texto pode estar na propria linha, entao a folga antes e depois
  // aceita quebra — o texto em si, nao: assim `(entry) => entry.outcome !== ...`
  // continua sendo codigo e uma frase escrita a mao continua sendo achada.
  assert.deepEqual(
    [...jsx.matchAll(/>\s*[A-Za-zÀ-ÿ][^<>{}\n";]*\s*</g)].map(
      (match) => match[0],
    ),
    [],
    "todo no de texto precisa sair de t()",
  );
  assert.deepEqual(
    [...jsx.matchAll(/(?:placeholder|aria-label|title|alt)="[^"]+"/g)].map(
      (m) => m[0],
    ),
    [],
    "atributo visivel tambem e texto de interface",
  );
  // `defaultValue` esconderia a frase no componente e faria o catalogo mentir
  // sobre estar completo.
  assert.doesNotMatch(panel, /defaultValue/);
  assert.match(panel, /const \{ t \} = useTranslation\(\);/);
});

test("as chaves de publicacao existem nos DOIS catalogos, sem duplicata e sem sobra", () => {
  assert.deepEqual(
    ptKeys.duplicates,
    [],
    "chave repetida no mesmo objeto quebra o typecheck (TS1117)",
  );
  assert.deepEqual(enKeys.duplicates, []);
  assert.ok(ptKeys.keys.size > 0);

  // en-US e tipado contra pt-BR: chave faltando derruba o build, mas chave a
  // MAIS passa e vira texto que ninguem nunca ve.
  assert.deepEqual(
    [...ptKeys.keys].filter((key) => !enKeys.keys.has(key)),
    [],
    "chave sem par em en-US",
  );
  assert.deepEqual(
    [...enKeys.keys].filter((key) => !ptKeys.keys.has(key)),
    [],
    "chave sobrando em en-US",
  );

  // Chave citada e ausente do catalogo aparece CRUA na tela — o caminho inteiro,
  // no lugar da frase.
  assert.deepEqual(
    [...referenced].filter((key) => !declared(ptKeys.keys, key)),
    [],
    "o codigo cita chave que pt-BR nao tem",
  );
  assert.deepEqual(
    [...referenced].filter((key) => !declared(enKeys.keys, key)),
    [],
    "o codigo cita chave que en-US nao tem",
  );

  // O outro sentido: texto traduzido que ninguem mostra e aviso que o operador
  // devia ter lido e nao le, ou sobra de uma chave renomeada.
  const canonical = (key) =>
    key.replace(/_(?:zero|one|two|few|many|other)$/, "");
  assert.deepEqual(
    [...new Set([...ptKeys.keys].map(canonical))].filter(
      (key) => !referenced.has(key),
    ),
    [],
    "chave de publicacao que a tela nunca usa",
  );
});

test("rotulo com numero concorda com a contagem, nos dois idiomas", () => {
  // O numero e o rotulo sao elementos separados. Sem `count`, i18next devolve a
  // forma _other e a tela escreve "1 itens a criar" logo acima de um botao que
  // pede confianca — o texto mais barato de errar na tela mais caro de errar.
  const plurals = [...ptKeys.keys]
    .filter((key) => key.endsWith("_one"))
    .map((key) => key.replace(/_one$/, ""));
  assert.ok(plurals.length > 0, "o painel precisa de rotulos pluralizados");

  const missing = [];
  for (const [label, source] of [
    ["panel", panel],
    ["center", center],
  ]) {
    for (const match of source.matchAll(
      /"integrations\.center\.publication\.([\w.]+)"/g,
    )) {
      if (!plurals.includes(match[1])) continue;
      // O `count` pode vir na linha seguinte: a chamada quebra em varias linhas
      // quando o caminho e longo.
      if (!/count:/.test(source.slice(match.index, match.index + 200))) {
        missing.push(`${label}:${match[1]}`);
      }
    }
  }
  assert.deepEqual(missing, [], "chave plural usada sem count");
});

test("dinheiro so em centavos, convertido uma unica vez na exibicao", () => {
  // Centavo inteiro e a unica representacao que nao acumula erro de ponto
  // flutuante. Uma segunda conversao dentro do componente publica o preco com
  // um centavo de diferenca do que o operador confirmou.
  const types = apiClient.slice(
    apiClient.indexOf("export type CatalogItemPlanAction"),
    apiClient.indexOf("export type PlatformIntegrationDataHealth"),
  );
  assert.ok(types.length > 0);
  assert.match(types, /priceCents: number;/);
  assert.match(types, /priceDeltaCents: number \| null;/);
  assert.match(types, /largestPriceSwingCents: number;/);
  assert.doesNotMatch(
    types,
    /\b(?:price|amount|total|value|priceReais|priceBrl|priceFormatted)\??:\s*(?:number|string)/,
    "campo de dinheiro sem `Cents` no nome convida a conversao errada",
  );

  // Todo valor que chega a tela como dinheiro vem de uma variavel em centavos, e
  // passa pelo formatador regionalizado, que delega os centavos inteiros ao
  // Money Core sem fazer uma segunda conversao de ponto flutuante.
  const money = callArguments(panel, "formatCurrency");
  assert.ok(money.length >= 5, "a revisao mostra dinheiro em varios lugares");
  assert.deepEqual(
    money.filter((argument) => !/Cents/.test(argument)),
    [],
    "formatCurrency so aceita centavos",
  );
  assert.match(formatters, /export function formatCurrency\(\s*cents: number,/);
  assert.match(formatters, /return formatCanonicalMoney\(cents, \{/);
  assert.doesNotMatch(formatters, /cents\s*\/\s*100/);
  for (const forbidden of [
    /\/\s*100/,
    /\*\s*100/,
    /toFixed/,
    /Intl\.NumberFormat/,
  ]) {
    assert.doesNotMatch(
      panel,
      forbidden,
      "a conversao de centavos nao pode ser reimplementada no componente",
    );
  }
  // O que sobe para o servidor nao carrega preco: a tela confirma uma intencao
  // (confirm + reason + a assinatura do plano), e a conversao para a unidade
  // monetaria do parceiro acontece na fronteira.
  assert.match(
    apiClient,
    /publishIntegrationCatalog\(\s*token: string,\s*publicId: string,\s*body: \{ confirm: string; reason: string; planFingerprint: string \},\s*\)/,
  );
});

test("so a marca do parceiro e cor literal, e todo token existe nos dois temas", () => {
  // Cor literal fora da marca quebra em tema escuro sem aviso: o fundo flipa e o
  // texto fica ilegivel numa tela que o operador usa para decidir preco.
  const literals = [
    ...new Set(
      [...cssSection.matchAll(/#[0-9a-fA-F]{3,8}|\brgba?\(|\bhsla?\(/g)].map(
        (m) => m[0],
      ),
    ),
  ];
  assert.deepEqual(
    literals,
    ["#ea1d2c"],
    "so o vermelho do iFood pode ser literal",
  );
  // E ele so pinta trilho e borda: `#fff` sobre `#ea1d2c` da 4,45:1 e reprovaria
  // AA para texto normal.
  for (const line of cssSection
    .split(/\r?\n/)
    .filter((l) => l.includes("#ea1d2c"))) {
    assert.match(
      line,
      /box-shadow|border/,
      `#ea1d2c fora de trilho/borda: ${line.trim()}`,
    );
  }

  // Token inexistente nao falha: cai no fallback e o aviso perde a cor de
  // alerta — foi exatamente o que aconteceu com `--ros-color-warning-strong`.
  const tokens = read("../design-system/v2/tokens.css");
  const foundations = read("../design-system/v2/foundations.css");
  const defined = tokens + foundations;
  const dark = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  const used = [
    ...new Set(
      [...cssSection.matchAll(/var\((--ros-[\w-]+)/g)].map((m) => m[1]),
    ),
  ];
  assert.ok(used.length > 0);
  assert.deepEqual(
    used.filter((token) => !defined.includes(`${token}:`)),
    [],
    "token usado e nunca definido",
  );
  assert.deepEqual(
    used.filter((token) => !dark.includes(`${token}:`)),
    [],
    "token que nao flipa no tema escuro",
  );
});

test("o painel so aparece para provider que sabe receber cardapio", () => {
  // Sem o gate, um provider novo ganha o botao de publicar por herança e a falha
  // do adapter aparece DEPOIS da confirmacao — quando o operador ja acredita que
  // a loja foi reescrita.
  assert.match(
    center,
    /providerSupportsCatalogPublication\(selected\.provider\) && \(/,
  );
  // A lista explicita mora num modulo pequeno (o Cardapio pergunta ao abrir);
  // o modulo das regras a reexporta, e quem importa dele continua igual.
  const providers = read("./catalog-publication-providers.js");
  assert.match(providers, /new Set\(\["ifood"\]\)/);
  assert.match(rules, /export \{ providerSupportsCatalogPublication \} from "\.\/catalog-publication-providers\.js";/);
});

test("publicar descarta o plano em vez de deixar deltas mortos na tela", () => {
  // O plano descrevia a loja ANTES da escrita. Mantido na tela, ele mostra
  // diferencas que acabaram de deixar de existir e convida a publicar de novo.
  const success = /onSuccess: \(result\) => \{[\s\S]*?\},\s*\}\);/.exec(panel);
  assert.ok(success, "a mutation precisa tratar o sucesso");
  assert.match(success[0], /setOpened\(false\);/);
  assert.match(
    success[0],
    /queryClient\.removeQueries\(\{\s*queryKey: \["integration-catalog-preview", connection\.publicId\],\s*\}\);/,
  );
  assert.match(success[0], /setConfirm\(""\);/);
  assert.match(success[0], /onPublished\(result\);/);
  // E o aviso do pai relata as duas metades — publicados do resumo, falhas
  // contadas da LISTA pelo modulo testado, nunca um numero solto do payload.
  assert.match(
    center,
    /count: result\.summary\.published,\s*failed: countPublicationFailures\(result\.items\),/,
  );
});
