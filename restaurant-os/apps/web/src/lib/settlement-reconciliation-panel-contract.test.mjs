import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

/**
 * Painel da conciliacao D+1 (relatorio de liberacoes do Mercado Pago).
 *
 * Contrato de TEXTO, sem renderizador (molde: payment-account-panel-contract):
 * o cliente chama exatamente as rotas que o servidor declara; o arquivo e lido
 * e hasheado no navegador e o hash viaja com o corpo; o botao nao dispara sem
 * motivo nem sem segundo fator; as colunas por dia existem via t() e cada
 * chave vive nos DOIS catalogos; a folha nao tem hex nem gradiente; o painel
 * entra na aba Recebimento por import() proprio; e o controller cobra
 * `settings.manage` + StepUpGuard para escrever e `settings.view` para ler.
 */
const read = (rel) =>
  readFileSync(new URL(rel, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const panel = read("../components/settings/SettlementReconciliationPanel.tsx");
const css = read("../components/settings/settlement-reconciliation-panel.css");
const center = read("../components/settings/SettingsCenter.tsx");
const api = read("./api.ts");
const ptBR = read("../i18n/locales/parts/pt-BR.settings.ts");
const enUS = read("../i18n/locales/parts/en-US.settings.ts");
const controller = read(
  "../../../../services/api/src/payments/settlement/payment-settlement.controller.ts",
);
const parser = read(
  "../../../../services/api/src/payments/settlement/mercadopago-released-money.parser.ts",
);
const designContract = read(
  "../../../../scripts/check-web-design-contract.mjs",
);

test("cliente e servidor falam das mesmas quatro rotas", () => {
  assert.match(
    api,
    /"\/payments\/settlements\/mercadopago\/imports",\s*\{ method: "POST", token, body \}/,
  );
  assert.match(
    api,
    /"\/payments\/settlements\/mercadopago\/imports", \{ token, query \}/,
  );
  assert.match(
    api,
    /`\/payments\/settlements\/mercadopago\/imports\/\$\{id\}`/,
  );
  assert.match(
    api,
    /"\/payments\/settlements\/mercadopago\/days",\s*\{ token, query \}/,
  );
  assert.match(controller, /@Controller\('payments\/settlements'\)/);
  assert.match(controller, /@Post\('mercadopago\/imports'\)/);
  assert.match(controller, /@Get\('mercadopago\/imports'\)/);
  assert.match(controller, /@Get\('mercadopago\/imports\/:id'\)/);
  assert.match(controller, /@Get\('mercadopago\/days'\)/);
});

test("o arquivo e lido no navegador (FileReader, sem normalizar) e o SHA-256 viaja com o corpo", () => {
  assert.match(panel, /new FileReader\(\)/);
  assert.match(panel, /reader\.readAsText\(file\)/);
  assert.match(
    panel,
    /subtle\.digest\("SHA-256", new TextEncoder\(\)\.encode\(text\)\)/,
  );
  assert.match(panel, /expectedSha256: lido\.sha256/);
  assert.match(panel, /csvText: lido\.text/);
  // O nome so vai quando cabe no formato que o DTO aceita.
  assert.match(
    panel,
    /FILE_NAME\.test\(lido\.name\) \? \{ fileName: lido\.name \} : \{\}/,
  );
});

test("motivo com piso de 8 e botao desabilitado sem arquivo, sem motivo ou sem segundo fator", () => {
  assert.match(panel, /const REASON_MIN = 8;/);
  assert.match(
    panel,
    /const motivoCurto = motivo\.trim\(\)\.length < REASON_MIN;/,
  );
  assert.match(
    panel,
    /const semSegundoFator = mfa\.data \? !mfa\.data\.enabled : false;/,
  );
  assert.match(
    panel,
    /const podeImportar =\s*canManage &&\s*arquivo !== null &&\s*!motivoCurto &&\s*!semSegundoFator &&\s*!importar\.isPending &&\s*!lendo;/,
  );
  assert.match(panel, /disabled=\{!podeImportar\}/);
  assert.match(panel, /settings\.settlement\.upload\.mfaRequired/);
  // O bloco de upload inteiro so existe para quem gere; leitura e settings.view.
  assert.match(
    panel,
    /\{canManage \? \(\s*<section className="srp__card srp__upload">/,
  );
});

test("resultado do import em faixa no proprio bloco (nada de toast), com o saldo conferido", () => {
  assert.doesNotMatch(panel, /toast/i);
  assert.match(
    panel,
    /className=\{\s*recibo\.balanceConsistent\s*\? "srp__done"\s*: "srp__done srp__done--warn"\s*\}/,
  );
  assert.match(panel, /settings\.settlement\.upload\.duplicate/);
  // Reenvio do mesmo arquivo recasa contra o razao: a faixa diz quantas
  // linhas mudaram, ou que o arquivo nao passa mais na leitura de hoje.
  assert.match(panel, /settings\.settlement\.upload\.rematched/);
  assert.match(panel, /settings\.settlement\.upload\.rematchSkipped/);
  assert.match(panel, /dia\.chargebackDebitsCents/);
  assert.match(panel, /dia\.withdrawalDebitsCents/);
  assert.match(panel, /settings\.settlement\.days\.balanceOk/);
  assert.match(panel, /settings\.settlement\.days\.balanceBroken/);
  assert.match(panel, /settings\.settlement\.upload\.ignoredColumns/);
});

test("a tabela por dia tem as dez colunas via t(), com formatCurrency/formatDate e nunca toLocaleString", () => {
  for (const column of [
    "day",
    "credits",
    "debits",
    "fees",
    "chargebacksAndWithdrawals",
    "matched",
    "unmatchedNoCharge",
    "chargesWithoutRelease",
    "amountMismatch",
    "refundMismatch",
  ]) {
    assert.match(
      panel,
      new RegExp(`settings\\.settlement\\.days\\.columns\\.${column}`),
      `coluna ${column}`,
    );
  }
  assert.match(panel, /formatCurrency\(dia\.creditsCents\)/);
  assert.match(panel, /formatDate\(`\$\{dia\.day\}T12:00:00`\)/);
  assert.doesNotMatch(panel, /toLocaleString/);
  assert.match(panel, /refetchInterval: 150_000/);
  assert.match(panel, /queryKey: \["payment-settlements", "days", from, to\]/);
});

test("cada chave do painel existe nos DOIS catalogos, na parte settings", () => {
  const keys = [
    "kicker",
    "title",
    "subtitle",
    "loading",
    "loadFailed",
    "label",
    "hint",
    "fileChosen",
    "fileSummary",
    "sha256",
    "reasonLabel",
    "reasonPlaceholder",
    "reasonTooShort",
    "submit",
    "working",
    "done",
    "duplicate",
    "rematched_one",
    "rematched_other",
    "rematchSkipped",
    "chargebacksAndWithdrawals",
    "ignoredColumns",
    "mfaRequired",
    "desc",
    "from",
    "to",
    "empty",
    "emptyRange",
    "unmatchedNoCharge",
    "chargesWithoutRelease",
    "amountMismatch",
    "refundMismatch",
    "balanceOk",
    "balanceBroken",
    "MATCHED",
    "UNMATCHED_NO_CHARGE",
    "AMOUNT_MISMATCH",
    "REFUND_MATCHED",
    "REFUND_MISMATCH",
    "REFUND_WITHOUT_INTENT",
    "RESERVE",
    "BALANCE_ROW",
    "IGNORED",
    "csvInvalid",
    "csvInvalidLine",
    "importInProgress",
    "headerUnknown",
    "tooLarge",
    "hashMismatch",
    "branchRequired",
    "unreadable",
    "generic",
    "updatedAt_one",
    "updatedAt_other",
  ];
  const ptBlock = ptBR.slice(ptBR.indexOf("    settlement: {"));
  const enBlock = enUS.slice(enUS.indexOf("    settlement: {"));
  assert.ok(
    ptBlock.length > 100 && enBlock.length > 100,
    "bloco settlement ausente",
  );
  for (const key of keys) {
    assert.match(ptBlock, new RegExp(`^\\s+${key}:`, "m"), `pt-BR sem ${key}`);
    assert.match(enBlock, new RegExp(`^\\s+${key}:`, "m"), `en-US sem ${key}`);
  }
  // Plural pelo i18next, nunca "(s)".
  assert.doesNotMatch(ptBlock, /\(s\)/);
  assert.doesNotMatch(enBlock, /\(s\)/);
  // Toda t() do painel aponta para settings.settlement.* ou common.*. O
  // lookbehind exclui `digest("SHA-256"` e afins: so o `t(` solto conta.
  for (const match of panel.matchAll(/(?<![\w.])t\(\s*"([^"]+)"/g)) {
    assert.ok(
      match[1].startsWith("settings.settlement.") ||
        match[1].startsWith("common."),
      `chave fora do namespace: ${match[1]}`,
    );
  }
});

test("a folha usa so tokens: sem hex literal e sem gradiente; e esta na lista fixa do contrato de design", () => {
  assert.doesNotMatch(css, /#[0-9a-fA-F]{3,8}\b/);
  assert.doesNotMatch(css, /gradient\(/);
  assert.match(css, /var\(--ros-brand-action\)/);
  assert.match(css, /var\(--ros-on-brand\)/);
  assert.match(
    designContract,
    /"apps\/web\/src\/components\/settings\/settlement-reconciliation-panel\.css"/,
  );
});

test("SettingsCenter monta o painel dentro de .set-money-panels por import() proprio (orcamento da rota)", () => {
  assert.match(
    center,
    /const SettlementReconciliationPanel = retryableLazyComponent\(\(\) =>\s*import\("\.\/SettlementReconciliationPanel"\)/,
  );
  assert.doesNotMatch(center, /^import .*SettlementReconciliationPanel/m);
  const panels = center.indexOf('<div className="set-money-panels">');
  const mount = center.indexOf("<SettlementReconciliationPanel", panels);
  const close = center.indexOf("</div>", panels);
  assert.ok(
    panels !== -1 && mount !== -1 && mount < close,
    "painel fora de .set-money-panels",
  );
  assert.match(
    center,
    /<Suspense\s+fallback=\{\s*<p className="pac__loading">\s*\{t\("settings\.settlement\.loading"\)\}/,
  );
});

test("o controller cobra settings.manage + StepUpGuard + recibo http para escrever e settings.view para ler", () => {
  const postAt = controller.indexOf("@Post('mercadopago/imports')");
  const before = controller.slice(0, postAt);
  const lastPermission = before.lastIndexOf("@RequirePermissions(");
  assert.match(
    before.slice(lastPermission),
    /@RequirePermissions\('settings\.manage'\)/,
  );
  assert.match(before.slice(lastPermission), /@UseGuards\(StepUpGuard\)/);
  assert.match(
    before.slice(lastPermission),
    /scope: 'payment\.settlement\.import',\s*execution: 'http'/,
  );
  assert.match(
    before.slice(lastPermission),
    /@Throttle\(\{ default: \{ limit: 5, ttl: 60_000 \} \}\)/,
  );
  assert.equal(
    (controller.match(/@RequirePermissions\('settings\.view'\)/g) ?? []).length,
    3,
  );
  assert.equal(
    (controller.match(/@UseGuards\(StepUpGuard\)/g) ?? []).length,
    1,
  );
});

test("o parser do servidor le por lista fechada de quinze colunas e devolve so NOMES das ignoradas", () => {
  const list = parser.slice(
    parser.indexOf("MERCADOPAGO_RELEASED_MONEY_COLUMNS = ["),
    parser.indexOf("] as const;"),
  );
  assert.equal((list.match(/'[A-Z_]+'/g) ?? []).length, 15);
  assert.match(parser, /ignoredColumns\.push\(name\.slice\(0, 64\)\);/);
  assert.doesNotMatch(list, /PAYER|NAME|EMAIL|DOC/);
  // Largura diferente do cabecalho e ERRO (a posicao das colunas deixa de
  // valer), nunca aviso: e o que faz a lista valer para toda linha.
  assert.doesNotMatch(parser, /ROW_WIDTH_MISMATCH/);
  assert.match(
    parser,
    /if \(cells\.length !== headerCells\.length\) \{\s*(?:\/\/[^\n]*\n\s*)*throw new SettlementCsvError\(/,
  );
  // Campo textual persistido tem teto, como ignoredColumns.
  assert.match(parser, /export const SETTLEMENT_MAX_TEXT_CELL = 64;/);
  assert.match(parser, /trimmed\.slice\(0, SETTLEMENT_MAX_TEXT_CELL\)/);
});

test("a recusa de uma linha chega ao operador com o NUMERO da linha (nunca a celula) e o arquivo em voo com 409 proprio", () => {
  assert.match(
    panel,
    /const line = serverErrorInteger\(erro, "line"\);\s*return line !== null\s*\? t\("settings\.settlement\.errors\.csvInvalidLine", \{ line \}\)\s*: t\("settings\.settlement\.errors\.csvInvalid"\);/,
  );
  assert.match(
    panel,
    /if \(code === "SETTLEMENT_IMPORT_IN_PROGRESS"\) \{\s*return t\("settings\.settlement\.errors\.importInProgress"\);/,
  );
  // O painel nunca interpola texto do servidor: so o inteiro `line`.
  assert.doesNotMatch(panel, /serverOperatorPhrase|\.payload\b/);
  for (const catalog of [ptBR, enUS]) {
    const block = catalog.slice(catalog.indexOf("    settlement: {"));
    assert.match(block, /csvInvalidLine:\s*\n?\s*"[^"]*\{\{line\}\}[^"]*"/);
  }
});
