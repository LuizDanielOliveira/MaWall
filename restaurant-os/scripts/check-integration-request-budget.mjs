import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("..", import.meta.url)));
const center = readFileSync(
  resolve(root, "apps/web/src/components/integrations/IntegrationCenter.tsx"),
  "utf8",
);
const manifest = readFileSync(
  resolve(
    root,
    "apps/web/src/components/integrations/integration-hub-manifest.ts",
  ),
  "utf8",
);
const apiClient = readFileSync(
  resolve(root, "apps/web/src/lib/api.ts"),
  "utf8",
);
const ordersCenter = readFileSync(
  resolve(root, "apps/web/src/components/orders/OrdersCenter.tsx"),
  "utf8",
);
const autoPrintPlanner = readFileSync(
  resolve(root, "apps/web/src/lib/channel-auto-print.js"),
  "utf8",
);
const webhookPortal = readFileSync(
  resolve(
    root,
    "apps/web/src/components/integrations/WebhookDeliveryPortal.tsx",
  ),
  "utf8",
);
const browserGate = readFileSync(
  resolve(root, "scripts/check-web-browser-quality.mjs"),
  "utf8",
);
const qualityAggregator = readFileSync(
  resolve(root, "scripts/check-web-quality.mjs"),
  "utf8",
);
const autoPrintStart = ordersCenter.indexOf("const autoPrintQuery = useQuery");
const autoPrintEnd = ordersCenter.indexOf(
  "const detailQuery = useQuery",
  autoPrintStart,
);
assert.ok(
  autoPrintStart >= 0 && autoPrintEnd > autoPrintStart,
  "missing auto-print query",
);
const autoPrintQuery = ordersCenter.slice(autoPrintStart, autoPrintEnd);

const required = [
  [/queryKey: \["integrations", "providers"\]/, "providers query"],
  [/queryKey: \["integrations", "connections"\]/, "connections query"],
  [/queryKey: \["integrations", "data-health"\]/, "data-health query"],
  [
    /activeTab === "activity" &&\s*activityView === "summary"/,
    "activity-only run and issue queries",
  ],
  [
    /activityView === "webhooks" && \(\s*<WebhookDeliveryPortal/,
    "explicit activity-view webhook portal",
  ],
  [/activeTab === "store"/, "lazy store tab"],
  [/activeTab === "catalog"/, "lazy catalog tab"],
  [/activeTab === "reviews"/, "lazy reviews tab"],
  [/activeTab === "settings"/, "lazy settings tab"],
  [/hasServerCapabilities/, "server provider capability manifest"],
  [/GENERIC_CAPABILITIES/, "safe generic provider fallback"],
  [/api\.integrationRunsCursor/, "cursor-paged sync runs"],
  [/api\.integrationReconciliationIssuesCursor/, "cursor-paged issues"],
  [/api\.integrationReceiptsCursor/, "cursor-paged inbound receipts"],
  [/api\.integrationCommandsCursor/, "cursor-paged provider commands"],
  [/api\.ordersCursor/, "cursor-paged connection orders"],
  [/api\.ordersSummary/, "server-side order summary"],
];

for (const [pattern, label] of required) {
  assert.match(`${center}\n${manifest}`, pattern, `missing ${label}`);
}

assert.doesNotMatch(
  center,
  /invalidateQueries\(\{\s*queryKey:\s*\["integrations"\]/,
  "integration mutations must not invalidate the whole integration namespace",
);
assert.match(
  apiClient,
  /pagination:\s*"cursor"/,
  "API client must opt in to cursor mode",
);
assert.match(
  webhookPortal,
  /api\.webhookDeliveriesCursor/,
  "webhook journal must use the cursor contract",
);
assert.doesNotMatch(
  ordersCenter,
  /limit:\s*200/,
  "order metrics must not download 200 order objects per heartbeat",
);
/*
 * A REGRA, e nao o numero 200. A linha acima nomeava um literal; trocar 200 por
 * 150 a satisfazia sem mudar nada do que ela existe para impedir. O que conta e
 * o tamanho do lote de PEDIDOS que a Central pede — em qualquer `api.orders(`,
 * e nao so naquele que dizia 200.
 *
 * A fila de aceite (`channelOrdersAwaitingCursor`, limite 100) fica de fora de
 * proposito: e pagina de CURSOR, compartilhada com o StorefrontAlert, e nao um
 * lote de objetos de pedido baixado por batida.
 */
for (const call of ordersCenter.matchAll(/api\.orders\(\s*token[\s\S]{0,400}?\}\)/g)) {
  assert.doesNotMatch(
    call[0],
    /limit:\s*\d{3,}/,
    "order queries must not download hundreds of order objects per heartbeat",
  );
}
/*
 * E o TOTAL do grupo "Pronto para sair" tem de vir de AGREGADO do servidor.
 * Sem esta linha, a cura do limite vira doenca: baixar 24 pedidos e escrever
 * "24" no cabecalho de um grupo que tem 90 faria a tela MENTIR sobre comida
 * pronta esperando saida — pior que o trafego que o limite custava.
 */
assert.match(
  ordersCenter,
  /key === "prontos"[\s\S]{0,400}?countOf\("READY"\)/,
  "the ready group total must come from the server aggregate, not from the page it downloaded",
);
assert.doesNotMatch(
  ordersCenter,
  /readyQuery\.data\?\.data\.length/,
  "the ready group total must never be a count of downloaded objects",
);
assert.match(
  autoPrintQuery,
  /api\.orderAutoPrintCandidates/,
  "auto-print must use the ticket-root cursor feed",
);
assert.match(
  autoPrintQuery,
  /pageIndex\s*<\s*AUTO_PRINT_MAX_CURSOR_PAGES/,
  "auto-print must drain every sequential cursor page",
);
assert.match(
  autoPrintQuery,
  /seenCursors\.has\(nextCursor\)/,
  "auto-print must fail closed on a repeated cursor",
);
assert.match(
  autoPrintQuery,
  /AUTO_PRINT_MAX_AGE_MS/,
  "auto-print feed must keep the bounded recovery window",
);
assert.doesNotMatch(
  autoPrintQuery,
  /api\.ordersCursor/,
  "auto-print must not regress to the first generic orders page",
);
assert.match(
  center,
  /selected\.provider\s*===\s*"ifood"[\s\S]{0,160}<IntegrationReadinessPanel/,
  "iFood readiness must not leak into generic provider health",
);
assert.match(
  autoPrintPlanner,
  /done\.has\(ticket\.id\)[\s\S]*claims\.get\(ticket\.id\)/,
  "auto-print dedupe and claims must be ticket-scoped",
);
assert.doesNotMatch(
  autoPrintPlanner,
  /done\.has\(order\.id\)|claims\.get\(order\.id\)/,
  "auto-print must not permanently dedupe a whole order",
);
assert.doesNotMatch(
  center,
  /const readiness = useIntegrationReadiness/,
  "the Hub must not fetch readiness before a connection tab is active",
);

const eagerHubKeys = ["providers", "connections", "data-health"].filter((key) =>
  center.includes(`queryKey: ["integrations", "${key}"]`),
);
const activitySummaryQueries = [
  "api.integrationRunsCursor",
  "api.integrationReconciliationIssuesCursor",
].filter((call) => center.includes(call));
const orderInitialQueries = [
  /queryKey:\s*\[\s*"integrations",\s*selectedId,\s*"orders",/,
  /queryKey:\s*\[\s*"integrations",\s*selectedId,\s*"orders-summary"\s*\]/,
].filter((signature) => signature.test(center));
const boundedCursorCalls = [
  "integrationRunsCursor",
  "integrationReconciliationIssuesCursor",
  "integrationReceiptsCursor",
  "integrationCommandsCursor",
  "ordersCursor",
].filter((call) =>
  new RegExp(`api\\.${call}[\\s\\S]{0,220}?limit:\\s*25`).test(center),
);

assert.match(
  qualityAggregator,
  /id:\s*"integration-budget"[\s\S]{0,100}check-integration-request-budget\.mjs/,
  "integration budget gate must be wired into the CI web-quality aggregator",
);
for (const runtimeCheck of [
  "integration-orders-cursor-pagination",
  "integration-runs-cursor-pagination",
  "integration-unknown-provider-safe-fallback",
  "integration-incompatible-deep-link-canonicalization",
  "integration-missing-connection-canonicalization",
  "integration-legacy-flag-fallback",
]) {
  assert.match(
    browserGate,
    new RegExp(runtimeCheck),
    `browser gate must execute ${runtimeCheck}`,
  );
}
assert.match(
  browserGate,
  /Array\.from\(\{ length: 57 \}/,
  "orders cursor fixture must exceed two 25-row pages",
);
assert.match(
  browserGate,
  /Array\.from\(\{ length: 31 \}/,
  "runs cursor fixture must exceed one 25-row page",
);

const contract = {
  hubSpecificRequests: eagerHubKeys.length,
  hubBudget: 4,
  overviewAdditionalRequests: 1,
  activitySummaryAdditionalRequests: activitySummaryQueries.length,
  ordersAdditionalRequests: orderInitialQueries.length,
  inactiveActivityViewRequests: 0,
  connectionSpecificBudget: 6,
  inactiveTabRequests: 0,
  boundedPageDefault: 25,
  boundedPageMaximum: 100,
  boundedCursorCallCount: boundedCursorCalls.length,
  browserRuntimeChecks: 6,
};

assert.equal(eagerHubKeys.length, 3, "Hub eager request set changed");
assert.equal(activitySummaryQueries.length, 2);
assert.equal(orderInitialQueries.length, 2);
assert.equal(boundedCursorCalls.length, 5);
assert.ok(contract.hubSpecificRequests <= contract.hubBudget);
assert.ok(
  contract.hubSpecificRequests + contract.overviewAdditionalRequests <=
    contract.connectionSpecificBudget,
);

console.log(
  `INTEGRATION_REQUEST_BUDGET_CONTRACT_VALID ${JSON.stringify(contract)}`,
);
