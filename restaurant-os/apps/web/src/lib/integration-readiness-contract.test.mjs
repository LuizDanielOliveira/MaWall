import assert from "node:assert/strict";
import { readFileSync as bytesDoArquivo } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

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
 * Contrato da PRONTIDAO PARA PRODUCAO e do SLOT DO WIDGET na interface.
 *
 * Esta e a tela que o dono abre no dia da virada, e o widget e a unica peca da
 * Onda 3 que depende inteiramente do Portal do Desenvolvedor. O que este
 * arquivo prende:
 *  1. a rota do backend, letra por letra, e a permissao que ela cobra;
 *  2. NENHUM texto de checklist mora no componente — o backend manda `key` e o
 *     texto vem do i18n por essa chave, nas DUAS linguas. Hardcode aqui faria
 *     a tela mentir em ingles e travar correcao de texto num deploy do front;
 *  3. `UNKNOWN` nunca conta como pronto nem pinta de verde: e trabalho que nao
 *     da para provar daqui, nao meio-pronto;
 *  4. `owner` aparece SEMPRE — quem resolve (voce ou o sistema) e metade da
 *     utilidade do item;
 *  5. o widget so embute com URL HTTPS; sem URL ha estado honesto explicando
 *     que depende do Portal, nunca um iframe quebrado;
 *  6. o iframe do widget e SANDBOX sem `allow-same-origin` (a dupla
 *     allow-scripts + allow-same-origin anula o sandbox).
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const panel = read("../components/integrations/IntegrationReadinessPanel.tsx");
/**
 * A leitura do checklist (hook + escolha do proximo bloqueio) mora fora do
 * componente: arquivo de componente que exporta funcao quebra o fast refresh
 * e reprova no lint (`react-refresh/only-export-components` e erro).
 */
const readinessLib = read("./integration-readiness.ts");
const widget = read("../components/integrations/ChannelWidgetSlot.tsx");
const center = read(
  "../components/integrations/IntegrationManagementCenter.tsx",
);
const css = read("../components/integrations/integrations.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

/** Chaves de item que a tela traduz; o backend manda a mesma `key`. */
/**
 * As chaves EXATAS que o backend emite em `item.key`
 * (integration-production-readiness.ts). A tela monta
 * `integrations.center.readiness.items.${item.key}.title` — qualquer outra
 * grafia aqui deixaria o catalogo fora de sincronia com o servidor e a tela
 * cairia no `defaultValue`, que e o texto do backend: o hardcode em ingles que
 * este contrato existe para impedir.
 */
const READINESS_ITEM_KEYS = [
  "connection_active",
  "polling_recent",
  "catalog_published",
  "products_unmapped",
  "commission_configured",
  "finance_reconciliation",
  "cancellation_reasons",
  "disputes_pending",
  "homologation_order",
  "homologation_logistics",
  "homologation_financial",
  "client_secret_rotation",
  "webhook_public_url",
  "widget_configured",
  "ifood_application_review",
  "ifood_merchant_authorization",
  "ifood_runtime",
];

test("api.ts declares the readiness route exactly as the backend serves it", () => {
  assert.match(apiSource, /integrationReadiness\(token: string, connection\?: string\)/);
  assert.match(
    apiSource,
    /apiFetch<IntegrationReadiness>\("\/integrations\/readiness", \{\s*token,/,
  );
});

test("the api types pin the four statuses and the two owners", () => {
  assert.match(
    apiSource,
    /status: "READY" \| "BLOCKED" \| "ACTION_REQUIRED" \| "UNKNOWN";/,
  );
  assert.match(apiSource, /owner: "SYSTEM" \| "MERCHANT";/);
  // `evidence` e OBJETO — e assim que o backend calcula
  // (`evidence?: Record<string, unknown>` em integration-production-readiness.ts,
  // com `{lastSuccessfulSyncAt, ageMs}`, `{open: 3}`, `{activeMappings}`).
  // Tipar como string fazia a tela descartar a evidencia de TODOS os itens, e
  // o operador nao distinguia uma parada de 6 minutos de uma de 6 dias.
  assert.match(apiSource, /evidence\?: Record<string, unknown> \| null;/);
  assert.match(
    apiSource,
    /export type IntegrationReadiness = \{\s*items: IntegrationReadinessItem\[\];\s*readyCount: number;\s*totalCount: number;\s*\};/,
  );
  // A URL do widget e chave OPERACIONAL do config da conexao.
  assert.match(apiSource, /widgetUrl\?: string \| null;/);
});

test("NO checklist copy is hardcoded in the component — everything comes by key", () => {
  // O texto sai do i18n indexado pela chave do servidor, com o texto do
  // servidor como ultimo recurso (item novo aparece legivel em vez de sumir).
  assert.match(
    panel,
    /t\(`integrations\.center\.readiness\.items\.\$\{item\.key\}\.title`, \{\s*defaultValue: item\.title,\s*\}\)/,
  );
  assert.match(
    panel,
    /item\.detailCode[\s\S]*?items\.\$\{item\.key\}\.details\.\$\{item\.detailCode\}/,
  );
  assert.match(panel, /t\(detailKey, \{\s*defaultValue: item\.detail,\s*\}\)/);
  assert.match(
    panel,
    /t\(`integrations\.center\.readiness\.status\.\$\{item\.status\}`\)/,
  );
  assert.match(
    panel,
    /t\(`integrations\.center\.readiness\.owner\.\$\{item\.owner\}`\)/,
  );
  // Nenhum texto de checklist como literal: as palavras que so poderiam vir
  // de um hardcode nao existem no fonte.
  for (const forbidden of [
    "Homologação",
    "Homologation",
    "Portal do Parceiro",
    "Partner Portal",
    "clientSecret rotation",
    "Rotação",
    "CNPJ",
  ]) {
    assert.ok(
      !panel.includes(forbidden),
      `texto de checklist hardcoded no componente: ${forbidden}`,
    );
  }
});

test("UNKNOWN never counts as ready and never wears the success tone", () => {
  assert.match(
    readinessLib,
    /items\.filter\(\(item\) => item\.status === "READY"\)\.length/,
    "o placar local so pode somar READY",
  );
  assert.match(panel, /UNKNOWN: CircleHelp/);
  assert.match(panel, /UNKNOWN: "is-unknown"/);
  // A fatia vai do seletor ate o FECHAMENTO da propria regra. Antes ia ate o
  // proximo seletor conhecido, e entao qualquer regra nova escrita no meio caia
  // dentro da amostra: um `.integration-readiness-next.is-ready` legitimo, com
  // token de sucesso, reprovava o teste do UNKNOWN. O que se quer garantir e o
  // corpo desta regra, nao o vizinho.
  const ruleBody = (selector) => {
    const start = css.indexOf(selector);
    assert.ok(start >= 0, `regra ausente no css: ${selector}`);
    return css.slice(start, css.indexOf("}", start) + 1);
  };
  const unknownIcon = ruleBody(
    ".integration-readiness-item.is-unknown > svg {",
  );
  assert.match(unknownIcon, /var\(--ros-text-muted\)/);
  assert.ok(
    !unknownIcon.includes("--ros-success"),
    "UNKNOWN nao pode usar token de sucesso",
  );
  const unknownChip = ruleBody(".integration-readiness-chip.is-unknown {");
  assert.ok(
    !unknownChip.includes("--ros-success"),
    "a pilula UNKNOWN nao pode usar token de sucesso",
  );
});

test("who resolves it is always on screen, and evidence is shown as data", () => {
  assert.match(
    panel,
    /integration-readiness-owner is-\$\{item\.owner\.toLowerCase\(\)\}/,
  );
  assert.match(panel, /item\.owner === "MERCHANT" \? \(/);
  // `evidence` e o objeto que o servidor mediu: a tela achata em `chave: valor`
  // sem interpretar. Objeto aninhado vira JSON em vez de `[object Object]`, e
  // evidencia ausente/vazia nao pode virar um traco fantasma que da ar de dado
  // onde nao ha nenhum.
  assert.match(
    panel,
    /if \(!evidence \|\| typeof evidence !== "object"\) return \[\];/,
  );
  assert.match(panel, /Object\.entries\(evidence\)\.map\(/);
  assert.match(
    panel,
    /typeof value === "string" \|\| typeof value === "number"\s*\? value\s*: JSON\.stringify\(value\)/,
  );
  // Lista vazia nao renderiza nada — `.map` sobre `[]` nao produz linha.
  assert.match(panel, /evidenceLines\(item\.evidence\)\.map\(\(line\) => \(/);
});

test("the panel is gated by the permission the backend requires", () => {
  // A permissao vale nos DOIS lados: o componente nao renderiza e a consulta
  // nem sai. `&& enabled` entrou depois para o cabecalho nao chamar o servidor
  // numa conta sem iFood; a permissao continua sendo pre-requisito.
  assert.match(panel, /const canView = can\("settings\.view"\);/);
  assert.match(panel, /if \(!canView\) return null;/);
  assert.match(readinessLib, /const canView = can\("settings\.view"\);/);
  assert.match(readinessLib, /enabled: Boolean\(token\) && canView/);
});

test("the widget only embeds an HTTPS url, sandboxed without allow-same-origin", () => {
  assert.match(
    widget,
    /function isEmbeddableWidgetUrl\(value: string \| null \| undefined\)/,
  );
  // O modulo exporta SO o componente: cada export extra vira divida no gate de
  // lint (react-refresh/only-export-components e erro, sem orcamento).
  assert.deepEqual(
    (widget.match(/^export /gm) ?? []).length,
    1,
    "ChannelWidgetSlot.tsx so pode exportar o componente",
  );
  assert.match(widget, /return new URL\(value\)\.protocol === "https:";/);
  assert.match(widget, /sandbox="allow-scripts allow-forms allow-popups"/);
  // Os comentarios saem porque o proprio cabecalho CITA `allow-same-origin`
  // para explicar por que ele esta de fora — a proibicao vale para o codigo.
  const widgetCode = widget
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:])\/\/.*$/gm, "$1");
  assert.ok(
    !widgetCode.includes("allow-same-origin"),
    "allow-same-origin junto de allow-scripts anula o sandbox",
  );
  assert.match(widget, /referrerPolicy="no-referrer"/);
  assert.match(widget, /rel="noreferrer noopener"/);
  // Sem URL: estado com o passo exato, nunca um iframe vazio.
  assert.match(widget, /integration-widget-empty/);
  assert.match(widget, /widget\.notConfigured/);
  assert.match(widget, /widget\.invalidUrl/);
  assert.match(widget, /widget\.portalStep/);
  assert.match(widget, /embeddable && rawUrl \? \(/);
});

test("the widget url is read from the connection config, not invented", () => {
  assert.match(widget, /connection\.config\?\.widgetUrl \?\? null/);
  assert.match(
    center,
    /<ChannelWidgetSlot\s*key=\{`widget-\$\{selected\.publicId\}`\}\s*token=\{token as string\}\s*connection=\{selected\}\s*\/>/,
  );
  // O painel continua sendo renderizado pelo centro com o token. A lista de
  // props NAO entra no contrato: prende-la aqui fez este teste quebrar quando o
  // painel ganhou `onAction`, sem que nada do comportamento protegido mudasse.
  assert.match(
    center,
    /<IntegrationReadinessPanel\s+token=\{token as string\}/,
  );
});

/**
 * O checklist manda o dono gerar a URL do Widget no Portal. Sem um campo para
 * COLAR a URL de volta, `config.widgetUrl` era so leitura: o slot ficava em
 * "nao configurado" e o item `widget_configured` em ACTION_REQUIRED para
 * sempre, a menos que alguem editasse o Postgres a mao.
 */
test("the widget panel WRITES the url it reads", () => {
  // Escrita real, na mesma rota que ja mescla o config da conexao.
  assert.match(
    widget,
    /api\.updateIntegrationConnection\(token, connection\.publicId, \{/,
  );
  assert.match(
    widget,
    /config: \{ widgetUrl: trimmed\.length > 0 \? trimmed : null \}/,
  );
  // Campo vazio LIMPA (null); string vazia viraria "URL invalida" no slot.
  assert.ok(
    !/widgetUrl: trimmed\b(?!\.length)/.test(widget),
    "campo vazio precisa gravar null, nunca string vazia",
  );
  // O painel recebe o token para poder escrever.
  assert.match(widget, /token,\s*connection,\s*\}: \{\s*token: string;/);
  // A mesma validacao do embed decide se da para salvar: salvar uma URL que o
  // iframe recusaria trocaria "nao configurado" por um "configurado" morto.
  assert.match(
    widget,
    /const valid = trimmed\.length === 0 \|\| isEmbeddableWidgetUrl\(trimmed\);/,
  );
  assert.match(widget, /disabled=\{!valid \|\| !dirty \|\| save\.isPending\}/);
  // O checklist le o MESMO campo: salvar sem invalidar deixaria o item vermelho
  // ao lado de um widget ja configurado.
  assert.match(widget, /queryKey: \["integrations", "readiness"\]/);
  // Estados honestos, cada um com nome proprio.
  assert.match(widget, /widget\.urlInvalid/);
  assert.match(widget, /widget\.saveError/);
  assert.match(widget, /save\.isSuccess && !dirty/);
  // O modulo continua exportando SO o componente.
  assert.deepEqual((widget.match(/^export /gm) ?? []).length, 1);
});

test("every readiness and widget string exists in BOTH catalogues", () => {
  const shellKeys = [
    "title:",
    "subtitle:",
    "score:",
    "loading:",
    "loadError:",
    "empty:",
    "READY:",
    "BLOCKED:",
    "ACTION_REQUIRED:",
    "UNKNOWN:",
    "SYSTEM:",
    "MERCHANT:",
  ];
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const start = catalogue.indexOf("      readiness: {");
    assert.ok(start > -1, `${name} sem o bloco readiness`);
    const widgetStart = catalogue.indexOf("      widget: {");
    assert.ok(widgetStart > start, `${name} sem o bloco widget`);
    const readinessBlock = catalogue.slice(start, widgetStart);
    for (const key of shellKeys) {
      assert.ok(
        readinessBlock.includes(key),
        `${name} sem a chave ${key} em readiness`,
      );
    }
    // Cada item minimo tem titulo E passo exato, nas duas linguas.
    for (const itemKey of READINESS_ITEM_KEYS) {
      const at = readinessBlock.indexOf(`          ${itemKey}: {`);
      assert.ok(at > -1, `${name} sem o item ${itemKey}`);
      const itemBlock = readinessBlock.slice(at, at + 900);
      assert.ok(
        itemBlock.includes("title:"),
        `${name}: item ${itemKey} sem title`,
      );
      assert.ok(
        itemBlock.includes("detail:"),
        `${name}: item ${itemKey} sem detail`,
      );
    }
  }
});

/**
 * Bloco proprio: as chaves do widget nao podem depender do checklist para
 * serem verificadas — uma divergencia no readiness abortaria a asserção antes
 * de chegar aqui e o campo de URL passaria a viajar sem texto.
 */
test("every widget string exists in BOTH catalogues", () => {
  const widgetKeys = [
    "frameTitle:",
    "openExternal:",
    "notConfigured:",
    "invalidUrl:",
    "portalStep:",
    // Escrita da URL: sem estas o campo novo viaja sem rotulo nem erro.
    "urlLabel:",
    "urlPlaceholder:",
    "urlHint:",
    "save:",
    "saving:",
    "saved:",
    "saveError:",
    "urlInvalid:",
  ];
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const widgetStart = catalogue.indexOf("      widget: {");
    assert.ok(widgetStart > -1, `${name} sem o bloco widget`);
    // Ate o irmao seguinte: uma janela de N caracteres passaria a cortar o
    // bloco assim que ele crescesse, e o teste aprovaria por engano.
    const widgetBlock = catalogue.slice(
      widgetStart,
      catalogue.indexOf("      merchant: {", widgetStart),
    );
    assert.ok(widgetBlock.length > 0, `${name}: bloco widget vazio`);
    for (const key of widgetKeys) {
      assert.ok(
        widgetBlock.includes(key),
        `${name} sem a chave ${key} em widget`,
      );
    }
  }
});

test("every --ros token used by the readiness and widget styles flips in dark", () => {
  const tokens = read("../design-system/v2/tokens.css");
  const darkBlock = tokens.slice(tokens.indexOf('[data-theme="dark"]'));
  const start = css.indexOf(".integration-readiness {");
  const end = css.indexOf(".integration-authority > header > div {", start);
  assert.ok(
    start > -1 && end > start,
    "secoes de prontidao e widget sem limite valido",
  );
  const section = css.slice(start, end);
  const used = new Set(
    [...section.matchAll(/var\(\s*(--ros-[a-z0-9-]+)/g)].map(
      (match) => match[1],
    ),
  );
  assert.ok(used.size > 0, "as secoes novas precisam consumir tokens");
  for (const token of used) {
    assert.ok(
      tokens.includes(`${token}:`),
      `token inexistente em tokens.css: ${token}`,
    );
    if (token === "--ros-font-mono") continue;
    assert.ok(
      darkBlock.includes(`${token}:`),
      `token que nao flipa no dark: ${token}`,
    );
  }
});

/**
 * HIERARQUIA DA TELA (2026-08-06).
 *
 * O checklist ja media tudo o que faltava — "recebimento de eventos
 * BLOQUEADO", "produtos sem mapeamento: 1" — e mesmo assim custou horas
 * descobrir, porque ele renderizava em setimo lugar, abaixo da dobra, enquanto
 * o topo exibia um badge verde escrito "Ativa". A informacao existia; a ordem
 * e que estava errada. Este bloco prende a ordem, o badge honesto e os atalhos
 * do proximo bloqueio, que sao coisas faceis de desfazer sem perceber.
 */
test("readiness comes before every other panel of the connection", () => {
  const readinessAt = center.indexOf("<IntegrationReadinessPanel");
  const authorityAt = center.indexOf("<IntegrationAuthorityPanel");
  const feesAt = center.indexOf("<ChannelFeesPanel");
  assert.ok(readinessAt > 0, "o centro precisa renderizar o checklist");
  assert.match(
    center,
    /\{\(!hubExperience \|\|\s*activeTab === "overview" \|\|\s*activeTab === "health"\) &&\s*selected\.provider === "ifood" &&\s*selectedManifest\.capabilities\.has\("health"\) && \(\s*<IntegrationReadinessPanel/,
    "o checklist iFood so pode montar nas superficies overview/health com capability health",
  );
  assert.ok(
    readinessAt < authorityAt && readinessAt < feesAt,
    "o checklist tem que vir antes de autoridade e taxas: e ele que diz se algo funciona",
  );
});

/**
 * LIBERACAO SEM HOMOLOGACAO (16/08/2026).
 *
 * A parede de release saiu por decisao do dono, sem certificacao INT-01
 * (docs/releases/int01-owner-release-2026-08-16.md). A tela passou a ser o
 * unico lugar onde essa verdade aparece para quem opera, entao ela e contrato:
 *  1. o aviso abre a pagina, ANTES dos KPIs — o badge verde do topo foi
 *     exatamente o que ja enganou uma vez;
 *  2. o checklist e a primeira coisa util da conexao, antes dos botoes;
 *  3. as tres afirmacoes que precisam estar escritas: nao homologada, sem
 *     credencial nada sai, e a tentativa de homologacao tem custo;
 *  4. nada disso pode ser hardcode — as duas linguas ou nenhuma.
 */
test("the extracted release notice keeps its accessible bilingual content", () => {
  // A ordem depende da selecao e do modo de gestao. O teste de render real
  // integration-scope-notice.behavior cobre os quatro estados nos dois idiomas;
  // a posicao da definicao de um componente extraido nao e sua posicao no DOM.
  const noticeAt = center.indexOf("function IntegrationScopeNote(");
  assert.ok(noticeAt > 0, "a pagina precisa definir o aviso de liberacao");
  const notice = center.slice(
    noticeAt,
    center.indexOf("\nfunction ", noticeAt + 1),
  );
  assert.match(notice, /className=\{`integration-uncertified/);
  assert.match(notice, /role="note"/);
  assert.match(notice, /aria-labelledby="integration-uncertified-title"/);
  assert.match(notice, /id="integration-uncertified-title"/);
  assert.match(notice, /<details className="integration-scope-details">/);
  assert.match(notice, /integrations\.center\.workspace\.scopeDetails/);
  for (const key of [
    "integrations.center.uncertified.title",
    "integrations.center.uncertified.decision",
    "integrations.center.uncertified.notHomologated",
    "integrations.center.uncertified.noCredential",
    "integrations.center.uncertified.cost",
    "integrations.center.uncertified.docLink",
  ]) {
    assert.ok(notice.includes(key), `o aviso perdeu a chave ${key}`);
  }
  // Estilo por token, como o resto da tela: o aviso tem de sobreviver ao dark.
  assert.match(css, /\.integration-uncertified \{/);
});

test("the readiness checklist is the first useful thing in the connection", () => {
  const readinessAt = center.indexOf("<IntegrationReadinessPanel");
  const actionsAt = center.indexOf('className="integration-actions"');
  const replayAt = center.indexOf('className="integration-replay-confirm"');
  assert.ok(
    readinessAt < actionsAt,
    "o checklist precisa vir ANTES dos botoes de acao da conexao",
  );
  assert.ok(
    readinessAt < replayAt,
    "o checklist precisa vir antes do formulario de replay",
  );
});

test("no button pretends to work when the connection cannot operate", () => {
  // Reconciliar numa conexao DRAFT/PAUSED/DISCONNECTED nao tem espelho para
  // comparar: o clique produzia um resultado vazio com cara de veredito.
  assert.match(
    center,
    /onClick=\{\(\) => reconcile\.mutate\(selected\)\}\s*disabled=\{\s*reconcile\.isPending \|\|\s*ifoodManagementOnly \|\|\s*!canRunIntegrationOperations\(selected\.status\)\s*\}/,
    "reconciliar tem de obedecer a mesma trava de testar/sincronizar/replay",
  );
});

test("the uncertified notice exists in BOTH catalogues", () => {
  const keys = [
    "title:",
    "decision:",
    "notHomologated:",
    "noCredential:",
    "cost:",
    "docLink:",
  ];
  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const start = catalogue.indexOf("      uncertified: {");
    assert.ok(start > -1, `${name} sem o bloco uncertified`);
    const block = catalogue.slice(start, catalogue.indexOf("\n      }", start));
    for (const key of keys) {
      assert.ok(block.includes(key), `${name} sem a chave ${key}`);
    }
    // A static banner explains scope; it must not reject every application.
    assert.ok(
      /homologa/i.test(block),
      `${name}: o aviso precisa distinguir homologacao e ativacao`,
    );
    assert.doesNotMatch(
      block,
      /NÃO está homologada|NOT homologated|Liberado sem homologação|Released without certification/,
    );
  }
});

test("the header derives stalled state from selected health without an eager readiness query", () => {
  // O checklist consulta sua rota apenas quando o painel iFood esta montado.
  assert.doesNotMatch(center, /useIntegrationReadiness\(/);
  assert.match(panel, /useIntegrationReadiness\(token, true, connectionPublicId\)/);
  assert.match(
    readinessLib,
    /queryKey: \["integrations", "readiness", connectionPublicId \?\? null\]/,
  );
  // O header usa a saude ja carregada da conexao selecionada. Canal que
  // autentica mas nao recebe evento nao pode se anunciar saudavel.
  assert.match(center, /const selectedHealth =\s*health\.data\?\.find/);
  assert.match(
    center,
    /selectedHealth &&\s*canRunIntegrationOperations\(selected\.status\) &&\s*isIntegrationDataStale\(selectedHealth\.lastSuccessfulSyncAt\)/,
  );
  assert.match(center, /integrations\.center\.status\.notReceiving/);
  assert.match(center, /is-stalled/);
  assert.match(css, /\.integration-status\.is-stalled \{/);
  for (const [name, catalog] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    assert.ok(
      catalog.includes("notReceiving:"),
      `${name} sem a chave de canal parado`,
    );
  }
});

test("the panel leads with one blocker and keeps the rest auditable", () => {
  // Um item em destaque, escolhido por gravidade e desempatado pela ordem do
  // servidor — sem o desempate estavel o destaque trocaria a cada refetch.
  assert.match(readinessLib, /export function nextReadinessBlocker/);
  assert.match(readinessLib, /BLOCKED: 0,\s*ACTION_REQUIRED: 1,\s*UNKNOWN: 2,/);
  assert.match(
    readinessLib,
    /if \(!best \|\| rank < BLOCKER_RANK\[best\.status\]\) best = item;/,
  );
  // READY nunca e "proximo passo".
  assert.match(readinessLib, /if \(rank === BLOCKER_RANK\.READY\) continue;/);
  // Os 14 continuam inteiros, so que fechados.
  assert.match(panel, /<details className="integration-readiness-rest">/);
  assert.match(panel, /integrations\.center\.readiness\.list\.toggle/);
  for (const [name, catalog] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of ["allReady:", "merchantHint:", "goTo:", "toggle:"]) {
      assert.ok(catalog.includes(key), `${name} sem a chave ${key}`);
    }
  }
});

test("every shortcut of the next blocker points at an anchor that exists", () => {
  const catalogPanel = read(
    "../components/integrations/CatalogPublicationPanel.tsx",
  );
  const anchorBlock = panel.slice(
    panel.indexOf("const ITEM_ANCHOR"),
    panel.indexOf("};", panel.indexOf("const ITEM_ANCHOR")),
  );
  const anchors = [...anchorBlock.matchAll(/"([a-z-]+)",?\s*$/gm)].map(
    (match) => match[1],
  );
  assert.ok(
    anchors.length >= 4,
    "o mapa de ancoras nao pode esvaziar em silencio",
  );
  for (const anchor of anchors) {
    assert.ok(
      center.includes(`id="${anchor}"`) ||
        catalogPanel.includes(`id="${anchor}"`),
      `ancora sem destino no DOM: ${anchor}`,
    );
  }
  // Acao so roda sob a MESMA trava dos botoes de cima: nada de furar conexao
  // pausada por um atalho do checklist.
  assert.match(
    center,
    /if \(!canRunIntegrationOperations\(selected\.status\)\) return;/,
  );
});
