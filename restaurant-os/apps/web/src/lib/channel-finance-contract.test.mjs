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
 * Contrato do painel "Financeiro do iFood" (modulo Financial v3).
 *
 * O que este arquivo prende:
 *  1. as OITO rotas do backend, letra por letra (rota errada = 404 silencioso
 *     do guard fail-closed);
 *  2. os tipos do cliente espelham os do servico (`channel-finance.service.ts`)
 *     campo a campo — um campo renomeado de um lado so apareceria como "—"
 *     na tela de homologacao;
 *  3. os tetos do parceiro (8 dias de vendas, 33 de eventos) sao recortados
 *     ANTES da rede e a tela avisa o recorte;
 *  4. a aba "finance" existe na vitrine (manifesto, rota, servidor) e o painel
 *     e montado por ela;
 *  5. toda string do painel existe nos DOIS catalogos;
 *  6. o CSS usa so tokens semanticos (sobrevive ao tema escuro).
 */

const read = (relative) =>
  readFileSync(new URL(relative, import.meta.url), "utf8");

const apiSource = read("./api.ts");
const panel = read("../components/integrations/ChannelFinancePanel.tsx");
const financeUi = read("./channel-finance-ui.ts");
const center = read("../components/integrations/IntegrationManagementCenter.tsx");
const manifest = read("../components/integrations/integration-hub-manifest.ts");
const dashboardRoute = read("./dashboard-route.js");
const css = read("../components/integrations/integrations.css");
const serverService = read(
  "../../../../services/api/src/integrations/channel-finance.service.ts",
);
const serverController = read(
  "../../../../services/api/src/integrations/channel-finance.controller.ts",
);
const serverAdapter = read(
  "../../../../services/api/src/integrations/adapters/ifood.adapter.ts",
);
const schema = read("../../../../services/api/prisma/schema.prisma");
const serverManifest = read(
  "../../../../services/api/src/integrations/contracts/integration-provider-manifest.ts",
);
const ptBR = readCatalogSource("pt-BR");
const enUS = readCatalogSource("en-US");

test("api.ts declares the nine finance routes exactly as the backend serves them", () => {
  const base = String.raw`\/integrations\/connections\/\$\{encodeURIComponent\(publicId\)\}\/finance\/`;
  assert.match(apiSource, new RegExp(base + String.raw`\$\{resource\}\?\$\{query\.toString\(\)\}`));
  for (const resource of ["sales", "events", "settlements", "anticipations", "sales.csv"]) {
    assert.match(
      apiSource,
      new RegExp(String.raw`channelFinancePath\(publicId, "` + resource.replace(".", "\\.") + '"'),
      `recurso ${resource}`,
    );
  }
  assert.match(apiSource, new RegExp(base + String.raw`reconciliation\?\$\{query\.toString\(\)\}`));
  assert.match(apiSource, new RegExp(base + String.raw`reconciliation\/on-demand\``));
  assert.match(
    apiSource,
    new RegExp(base + String.raw`reconciliation\/on-demand\/\$\{encodeURIComponent\(requestId\)\}`),
  );
  // O POST sob demanda leva o periodo no CORPO (DTO validado no servidor).
  assert.match(apiSource, /channelFinanceRequestOnDemand\([\s\S]*?method: "POST", body: range/);
  // A LISTA persistida dos pedidos sob demanda (GET sem requestId).
  assert.match(
    apiSource,
    /channelFinanceOnDemandList\(token: string, publicId: string\) \{\s*return apiFetch<ChannelFinanceOnDemandList>\(\s*`\/integrations\/connections\/\$\{encodeURIComponent\(publicId\)\}\/finance\/reconciliation\/on-demand`,/,
  );
  assert.match(serverController, /@Get\('connections\/:publicId\/finance\/reconciliation\/on-demand'\)/);
});

test("on-demand requests are persisted server-side and the panel polls them with backoff (30s -> 5min)", () => {
  // Modelo + migracao: o requestId deixa de viver so na aba.
  assert.match(schema, /model ChannelFinanceOnDemandRequest \{/);
  assert.match(schema, /@@unique\(\[connectionId, requestId\]\)/);
  assert.match(serverService, /channelFinanceOnDemandRequest\.upsert\(/);
  assert.match(serverService, /IFOOD_RECONCILIATION_ON_DEMAND_EXISTING/);
  // Backoff fora do componente, com os degraus exatos.
  assert.match(financeUi, /export const ON_DEMAND_POLL_BASE_MS = 30_000;/);
  assert.match(financeUi, /export const ON_DEMAND_POLL_MAX_MS = 300_000;/);
  assert.match(financeUi, /export function onDemandPollInterval\(attempt: number\): number/);
  assert.match(panel, /refetchInterval: \(query\) =>\s*hasPendingOnDemand\(query\.state\.data\?\.items\)\s*\? onDemandPollInterval\(pollAttempt\)\s*: false/);
  assert.match(panel, /refetchIntervalInBackground: false/);
  assert.match(panel, /api\.channelFinanceOnDemandList\(token, connection\.publicId\)/);
  assert.match(panel, /<OnDemandRequestList/);
  assert.match(panel, /integrations\.center\.finance\.onDemand\.polling/);
});

test("settlement items carry an allowlist, never the partner's raw object", () => {
  const clientType = typeFieldNames(apiSource, "export type ChannelFinanceSettlementItem = {");
  assert.ok(!clientType.has("raw"), "api.ts: `raw` ainda sai para o navegador");
  const serverType = typeFieldNames(serverAdapter, "export type IfoodSettlementItem = {");
  assert.ok(!serverType.has("raw"), "adapter: `raw` ainda esta no tipo");
  assert.deepEqual([...clientType].sort(), [...serverType].sort());
  assert.match(serverAdapter, /export const IFOOD_SETTLEMENT_ITEM_FIELDS = Object\.freeze\(\[/);
});

test("events show their own date and trigger; payouts show the partner's fixed schedule", () => {
  assert.match(financeUi, /export function financeEventDate\(/);
  assert.match(panel, /integrations\.center\.finance\.events\.columns\.date/);
  assert.match(panel, /const date = financeEventDate\(event\);/);
  // O gatilho SEMPRE, nao so quando falta descricao.
  assert.match(panel, /\{event\.trigger \? ` · \$\{event\.trigger\}` : ""\}/);
  assert.doesNotMatch(panel, /event\.description \?\? event\.trigger/);
  assert.match(panel, /integrations\.center\.finance\.settlements\.schedule/);
  for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
    assert.match(source, /D\+30/, `${name}: o texto fixo de repasse precisa citar D+30`);
    assert.match(source, /D\+1\/D\+7/, `${name}: o texto fixo de repasse precisa citar D+1/D+7`);
  }
});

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

test("client finance types mirror the server service field by field", () => {
  const pairs = [
    ["ChannelFinanceUnavailable", "FinanceUnavailable"],
    ["ChannelFinanceSaleRow", "FinanceSaleRow"],
    ["ChannelFinanceSalesReport", "FinanceSalesReport"],
    ["ChannelFinanceEventsReport", "FinanceEventsReport"],
    ["ChannelFinanceReconciliationSummary", "ReconciliationSummary"],
    ["ChannelFinanceReconciliationReport", "FinanceReconciliationReport"],
  ];
  for (const [clientName, serverName] of pairs) {
    assert.deepEqual(
      [...typeFieldNames(apiSource, `export type ${clientName} = {`)].sort(),
      [...typeFieldNames(serverService, `export type ${serverName} = {`)].sort(),
      `${clientName} nao espelha ${serverName} do servidor`,
    );
  }
});

test("partner windows are clamped BEFORE the request and the screen says so", () => {
  assert.match(financeUi, /export const FINANCE_SALES_MAX_DAYS = 8;/);
  assert.match(financeUi, /export const FINANCE_EVENTS_MAX_DAYS = 33;/);
  assert.match(serverService, /IFOOD_SALES_MAX_WINDOW_DAYS/);
  assert.match(panel, /clampRange\(range, FINANCE_SALES_MAX_DAYS\)/);
  assert.match(panel, /clampRange\(range, FINANCE_EVENTS_MAX_DAYS\)/);
  assert.match(panel, /salesRange\.clamped\s*\?\s*t\("integrations\.center\.finance\.sales\.clamped"/);
  assert.match(panel, /eventsRange\.clamped\s*\?\s*t\("integrations\.center\.finance\.events\.clamped"/);
  // Recorte mantem o FIM (o mais recente) e nunca pede ao servidor o periodo cru.
  assert.match(financeUi, /beginDate: addCalendarDays\(range\.endDate, -\(maxDays - 1\)\)/);
  assert.match(panel, /api\.channelFinanceSales\(token, connection\.publicId, salesRange\.range\)/);
});

test("the finance tab exists everywhere a tab is declared, and mounts the panel", () => {
  assert.match(manifest, /"reviews",\r?\n\s+"finance",\r?\n\s+"activity",/);
  assert.match(dashboardRoute, /"reviews",\r?\n\s+"finance",\r?\n\s+"activity",/);
  assert.match(serverManifest, /'reviews',\r?\n(?:\s+\/\/\/.*\r?\n)*\s+'finance',/);
  assert.match(apiSource, /\| "reviews"\r?\n\s+\| "finance"/);
  assert.match(
    center,
    /\{\(!hubExperience \|\| activeTab === "finance"\) &&\s*selectedManifest\.capabilities\.has\("finance"\) && \(\s*<ChannelFinancePanel\s+token=\{token as string\}\s+connection=\{selected\}\s+canManage=\{canManage\}\s*\/>\s*\)\}/,
  );
});

test("every block shows WHEN it was read, and degrades with a reason instead of a blank", () => {
  assert.match(panel, /integrations\.center\.finance\.readAt/);
  assert.match(panel, /integrations\.center\.finance\.notRead/);
  assert.match(panel, /FINANCIAL_UNAVAILABLE:\s*"integrations\.center\.finance\.unavailable\.financialUnavailable"/);
  // A estimativa NOSSA fica ao lado da conta do parceiro, com a divergencia.
  assert.match(panel, /commissionDivergenceCents/);
  assert.match(panel, /integrations\.center\.finance\.sales\.diverges/);
  // Exportacao CSV existe e baixa pelo cliente (Blob), com o cookie de sessao.
  assert.match(panel, /api\.channelFinanceSalesCsv\(\s*token,\s*connection\.publicId,\s*salesRange\.range,?\s*\)/);
  assert.match(panel, /new Blob\(\[csv\], \{ type: "text\/csv;charset=utf-8" \}\)/);
});

test("every finance string exists in BOTH catalogs", () => {
  const used = new Set();
  for (const match of panel.matchAll(/"integrations\.center\.finance\.([a-zA-Z0-9_.]+)"/g)) {
    used.add(match[1]);
  }
  assert.ok(used.size > 40, "o painel deveria usar dezenas de strings");

  for (const [name, source] of [
    ["pt-BR", ptBR],
    ["en-US", enUS],
  ]) {
    const block = source.split(/\r?\n/);
    const start = block.findIndex((line) => /^ {6}finance: \{$/.test(line));
    assert.ok(start >= 0, `${name}: bloco finance ausente em integrations.center`);
    const leaves = new Set();
    const stack = [];
    for (let i = start + 1; i < block.length; i += 1) {
      const line = block[i];
      if (/^ {6}\},?$/.test(line)) break;
      const open = line.match(/^\s+([a-zA-Z0-9_]+): \{$/);
      if (open) {
        stack.push(open[1]);
        continue;
      }
      if (/^\s+\},?$/.test(line)) {
        stack.pop();
        continue;
      }
      const leaf = line.match(/^\s+([a-zA-Z0-9_]+):/);
      if (leaf) leaves.add([...stack, leaf[1]].join("."));
    }
    for (const key of used) {
      // Chaves plurais: `x_one`/`x_other` no catalogo, `x` no codigo.
      const ok = leaves.has(key) || (leaves.has(`${key}_one`) && leaves.has(`${key}_other`));
      assert.ok(ok, `${name}: falta integrations.center.finance.${key}`);
    }
    assert.ok(leaves.has("unavailable.other"), `${name}: falta finance.unavailable.other`);
  }
  // O rotulo da aba tambem.
  for (const [name, source] of [["pt-BR", ptBR], ["en-US", enUS]]) {
    assert.match(source, /^\s+finance: "[^"]+",$/m, `${name}: falta hub.tabs.finance`);
  }
});

test("the finance styles use semantic tokens only — they must survive dark mode", () => {
  const start = css.indexOf("/* ── Financeiro do canal (Financial v3 do parceiro)");
  assert.ok(start > -1, "bloco CSS do financeiro ausente");
  const block = css.slice(start);
  assert.doesNotMatch(block, /#[0-9a-fA-F]{3,8}\b/, "cor literal apaga o bloco no tema escuro");
  assert.doesNotMatch(block, /rgba?\(/, "cor literal apaga o bloco no tema escuro");
});
