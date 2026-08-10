import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { readCatalogSource } from "./locale-catalog.mjs";

/**
 * Contrato do FINANCEIRO POR CANAL na interface.
 *
 * O modulo financeiro do iFood responde 404 no sandbox: a comissao real nao
 * chega pela API. Logo a comissao e uma ESTIMATIVA configurada por conexao e
 * congelada por pedido — e a tela precisa DIZER isso. Estes testes prendem as
 * honestidades que ja custaram discussao:
 *  1. dinheiro nulo e "nao informado", nunca R$ 0,00;
 *  2. a nota de estimativa fica visivel junto dos numeros;
 *  3. pedidos sem comissao (ou sem total) geram aviso com o caminho da
 *     correcao;
 *  4. o shape do payload e o MESMO nos dois lados da fronteira HTTP.
 *
 * A versao anterior deste arquivo prendia o lado ERRADO do contrato: o tipo
 * achatado no front enquanto o backend emitia `channels[].finance` aninhado —
 * os dois conjuntos de teste passavam com a tela imprimindo R$ 0,00 em tudo.
 * Por isso este teste agora LE O BACKEND tambem: se um lado mudar o shape
 * sozinho, ele falha aqui, nao em producao.
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const reports = read("../components/reports/ReportsCenter.tsx");
const integrations = read("../components/integrations/IntegrationCenter.tsx");
const reportsCss = read("../reports.css");
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");
const apiTypes = read("./api.ts");
// A fronteira de verdade: o servico que emite o payload e o servico que
// persiste o config da conexao. Ler o texto deles aqui e o que impede os dois
// lados de divergirem em silencio de novo.
const reportsService = read(
  "../../../../services/api/src/reports/reports.service.ts",
);
const connectionsService = read(
  "../../../../services/api/src/integrations/integration-connections.service.ts",
);

test("null money renders as dash, never as zero", () => {
  // O helper que decide dash-vs-dinheiro existe...
  assert.match(
    reports,
    /moneyOrDash = \(cents: number \| null\) =>\s*cents === null \? "—" : money\(cents\)/,
  );
  // ...e TODAS as colunas de dinheiro do canal leem o bloco ANINHADO
  // `finance`, normalizando undefined para null. A leitura achatada
  // (`c.grossCents`) imprimia R$ 0,00 em tudo: undefined nao e null para o
  // moneyOrDash e caia no `?? 0` do formatador. `commissionCents` e
  // `paymentFeeCents` aparecem no BREAKDOWN (title da celula) — a coluna soma
  // os dois, mas cada parte continua legivel com a mesma regra do traco.
  for (const field of [
    "grossCents",
    "commissionCents",
    "paymentFeeCents",
    "deliveryFeeCents",
    "netCents",
  ]) {
    assert.match(
      reports,
      new RegExp(`moneyOrDash\\(c\\.finance\\?\\.${field} \\?\\? null\\)`),
      `coluna ${field} precisa ler c.finance com fallback null`,
    );
  }
  // Nenhuma leitura achatada pode sobrar.
  assert.doesNotMatch(
    reports,
    /c\.(grossCents|commissionCents|paymentFeeCents|deliveryFeeCents|netCents|ordersWithoutCommission|ordersWithoutTotal|reconciledOrders)/,
    "leitura achatada do financeiro reintroduz o R$ 0,00 fantasma",
  );
});

test("the iFood fee column sums commission + payment fee without inventing zeros", () => {
  // O somador preserva o traco: ambas as partes nulas = null (nao informado);
  // uma parte nula soma so o que foi informado — e o title diz qual falta.
  assert.match(reports, /const commission = finance\?\.commissionCents \?\? null;/);
  assert.match(reports, /const paymentFee = finance\?\.paymentFeeCents \?\? null;/);
  assert.match(
    reports,
    /if \(commission === null && paymentFee === null\) return null;/,
    "ambas nulas precisa continuar sendo traco, nunca R$ 0,00",
  );
  // A celula exibe a soma e carrega o breakdown no title.
  assert.match(reports, /moneyOrDash\(channelFeeCents\(c\.finance\)\)/);
  assert.match(reports, /reports\.channels\.feeBreakdown/);
});

test("the reconciled badge and the estimate note tell the truth about the source", () => {
  // Badge so quando ha pedido conciliado — e diz QUANTOS.
  assert.match(reports, /\(c\.finance\?\.reconciledOrders \?\? 0\) > 0/);
  assert.match(reports, /reports\.channels\.reconciledBadge/);
  // A nota de estimativa PERMANECE enquanto reconciledOrders < orders do
  // canal; so quando a conciliacao cobre tudo a nota troca para "conciliado".
  assert.match(
    reports,
    /\(c\.finance\?\.reconciledOrders \?\? 0\) >= c\.orders/,
  );
  assert.match(reports, /fullyReconciled \? \(/);
  assert.match(reports, /reports\.channels\.reconciledNote/);
  assert.match(reports, /reports\.channels\.estimateNote/);
});

test("the iFood row wears the accepted red brand chip", () => {
  assert.match(
    reports,
    /c\.origin === "IFOOD" \? \(\s*<i className="rep-origin-badge is-ifood">/,
  );
  // O chip da marca e o UNICO literal de cor admitido — e so ele.
  const badgeBlock = reportsCss.slice(reportsCss.indexOf(".rep-origin-badge"));
  assert.match(badgeBlock, /\.rep-origin-badge\.is-ifood\s*\{[^}]*#ea1d2c/);
  const newHexes = badgeBlock.match(/#[0-9a-fA-F]{3,8}\b/g) ?? [];
  assert.deepEqual(
    [...new Set(newHexes.map((h) => h.toLowerCase()))].sort(),
    ["#ea1d2c", "#fff"],
    "o bloco novo de CSS so pode conter a marca do iFood e o branco do texto sobre ela",
  );
});

test("the estimate note and both warnings are wired with i18n in both catalogues", () => {
  assert.match(reports, /reports\.channels\.estimateNote/);
  assert.match(reports, /reports\.channels\.missingCommissionTitle/);
  assert.match(reports, /reports\.channels\.missingCommissionBody/);
  assert.match(reports, /reports\.channels\.missingTotalTitle/);
  assert.match(reports, /reports\.channels\.missingTotalBody/);
  // Os avisos so aparecem quando ha o que avisar, e leem o bloco aninhado.
  assert.match(reports, /missingCommission > 0/);
  assert.match(reports, /missingTotal > 0/);
  assert.match(reports, /c\.finance\?\.ordersWithoutCommission \?\? 0/);
  assert.match(reports, /c\.finance\?\.ordersWithoutTotal \?\? 0/);

  for (const [name, catalogue] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    for (const key of [
      "estimateNote:",
      "missingCommissionTitle_one:",
      "missingCommissionTitle_other:",
      "missingCommissionBody:",
      "missingTotalTitle_one:",
      "missingTotalTitle_other:",
      "missingTotalBody:",
      "feeBreakdown:",
      "reconciledBadge_one:",
      "reconciledBadge_other:",
      "reconciledNote:",
      "channelGross:",
      "channelCommission:",
      "channelDeliveryFee:",
      "channelNet:",
      "channelOrders:",
      "channelAvgTicket:",
      "ifoodCommission:",
      "ifoodCommissionHint:",
      "ifoodCommissionInvalid:",
      "commissionUnset:",
      "ifoodDeliveryLabel:",
      "paymentFeeLabel:",
      "paymentFeeHint:",
      "presetLabel:",
      "portalWarning:",
      "saveFees:",
      "feesSaved:",
    ]) {
      assert.ok(catalogue.includes(key), `${name} sem a chave ${key}`);
    }
  }
});

test("the connection screen edits only the changed fee keys and the server really merges", () => {
  // Painel de edicao existe apenas quando o manifest declara a superficie de
  // loja. O guard por capability mantem o Hub extensivel sem liberar o painel
  // em adapters que nao implementam esse contrato.
  assert.match(
    integrations,
    /\(!hubExperience \|\| activeTab === "settings"\) &&\s*selectedManifest\.capabilities\.has\("store"\) && \(\s*<ChannelFeesPanel/,
  );
  // O PATCH manda SO as chaves ALTERADAS (montadas pelo helper testado em
  // integration-ui.test.mjs): reenviar merchantId/clientId daqui arriscaria
  // sobrescrever com dado velho de cache.
  assert.match(
    integrations,
    /const patch = buildChannelFeeConfigPatch\(configured, values\)/,
  );
  assert.match(integrations, /config: patch \?\? \{\}/);
  // Os presets vem dos planos OFICIAIS e todo campo segue editavel, com o
  // aviso de que o valor real e o do contrato no Portal do Parceiro.
  assert.match(integrations, /IFOOD_FEE_PRESETS/);
  assert.match(integrations, /commission\.portalWarning/);
  // A premissa que sustenta o envio parcial: o servidor MESCLA o patch sobre
  // o config existente. A versao anterior deste teste prendia a premissa sem
  // verifica-la — e o servidor substituia a coluna inteira, apagando
  // merchantId/clientId e derrubando a conexao no salvamento da comissao.
  assert.match(
    connectionsService,
    /mergeIntegrationConnectionConfig\(connection\.config, input\.config\)/,
    "o PATCH do servidor precisa mesclar o config, senao enviar so a chave editada apaga o resto",
  );
  // E o config VOLTA nas respostas (list + PATCH): e dele que a tela sabe o
  // que esta configurado — sem isso o aviso "sem comissao" persiste depois de
  // salvar.
  const configSelects =
    connectionsService.match(/^\s*config: true,\r?$/gm) ?? [];
  assert.ok(
    configSelects.length >= 2,
    "list() e a resposta do PATCH precisam selecionar `config`",
  );
  // O botao nao oferece salvamento vazio, invalido nem igual ao configurado:
  // `patch === null` = campo invalido; `{}` = nada mudou.
  assert.match(
    integrations,
    /const dirty = patch !== null && Object\.keys\(patch\)\.length > 0/,
  );
  // O texto do painel afirma o congelamento (proximos pedidos, nao o passado).
  assert.match(ptBR, /os já registrados mantêm a comissão da época/);
  assert.match(
    enUS,
    /already recorded orders keep the commission from their time/,
  );
});

test("the frozen channel finance shape is NESTED and identical on both sides of the wire", () => {
  // Backend: `ReportsService.channels` emite `channels[].finance` aninhado e
  // anulavel (null = origem sem vinculo de canal).
  assert.match(
    reportsService,
    /finance:\s*b\.finance\.linkedOrders === 0\s*\? null\s*:/,
    "o backend precisa emitir o financeiro aninhado em `finance`",
  );
  assert.match(
    reportsService,
    /ordersWithoutCommission: b\.finance\.ordersWithoutCommission/,
  );
  assert.match(
    reportsService,
    /ordersWithoutTotal: b\.finance\.ordersWithoutTotal/,
  );
  // Frontend: o tipo declara o MESMO aninhamento — foi um tipo achatado aqui
  // que fez a tela inteira imprimir R$ 0,00 com os testes verdes. A v2 poe
  // `paymentFeeCents` e `reconciledOrders` DENTRO do bloco `finance`, pelo
  // mesmo motivo.
  assert.match(
    apiTypes,
    /finance: \{[^}]*grossCents: number \| null;[^}]*commissionCents: number \| null;[^}]*paymentFeeCents: number \| null;[^}]*deliveryFeeCents: number \| null;[^}]*netCents: number \| null;[^}]*ordersWithoutCommission: number;[^}]*ordersWithoutTotal: number;[^}]*reconciledOrders: number;[^}]*\} \| null;/,
    "ChannelsReport precisa declarar o bloco `finance` aninhado e anulavel, com paymentFeeCents e reconciledOrders",
  );
  // O espelho do config editavel da conexao continua tipado — as tres chaves
  // de taxa (propria, entrega iFood, pagamento online) e o aceite automatico
  // da Onda 2 (booleano anulavel: ausente = desligado, nunca `false` fabricado).
  assert.match(
    apiTypes,
    /config\?: \{\s*commissionBps\?: number \| null;\s*commissionBpsIfoodDelivery\?: number \| null;\s*paymentFeeBps\?: number \| null;[\s\S]{0,400}?autoAcceptOrders\?: boolean \| null;\s*\} \| null;/,
  );
});
